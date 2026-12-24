import { AsyncLocalStorage } from 'node:async_hooks';
import { t } from './language.js';
import { RefractError } from './refract-client.js';
import { createQuotaLimiter } from './refract-quota.js';
import { markUncertain, refractErrorResponse } from './tool-response.js';

const configuration = Object.freeze({
  MCP_MAX_CALLS_PER_MINUTE: [300, 1_000_000],
  MCP_MAX_TOOL_CALLS_PER_MINUTE: [120, 1_000_000],
  MCP_MAX_CONCURRENT_CALLS: [8, 1024],
  MCP_TOOL_TIMEOUT_MS: [75_000, 3_600_000],
  MCP_MAX_UPSTREAM_REQUESTS: [128, 100_000],
  MCP_MAX_UPSTREAM_BYTES: [16 * 1024 * 1024, 1024 * 1024 * 1024],
  MCP_MAX_RESPONSE_BYTES: [4 * 1024 * 1024, 1024 * 1024 * 1024],
  MCP_MAX_RESULT_BYTES: [1024 * 1024, 1024 * 1024 * 1024],
  // Refract accepts 120 requests per minute and per key.
  MCP_REFRACT_REQUESTS_PER_MINUTE: [110, 1_000_000],
});

function failure(code) {
  return new RefractError('MCP resource limit reached.', { code });
}

// One instance per server factory: HTTP creates several MCP server objects but
// all of them act for the same fixed Refract principal and share these counters.
export function createRequestBudgets(env = process.env) {
  const limits = {};
  for (const [name, [defaultValue, maximum]] of Object.entries(configuration)) {
    const raw = env[name];
    if (raw !== undefined && (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)
      || !Number.isSafeInteger(Number(raw)) || Number(raw) > maximum)) {
      throw new Error(t(`${name} must be an integer between 1 and ${maximum}.`, `${name} doit être un entier entre 1 et ${maximum}.`));
    }
    limits[name] = raw === undefined ? defaultValue : Number(raw);
  }
  const storage = new AsyncLocalStorage();
  let active = 0;
  const recent = [];
  const byTool = new Map();
  function prune(timestamps, now) {
    while (timestamps.length && timestamps[0] <= now - 60_000) timestamps.shift();
  }

  return Object.freeze({
    quota: createQuotaLimiter({ limit: limits.MCP_REFRACT_REQUESTS_PER_MINUTE }),
    maxResultBytes: limits.MCP_MAX_RESULT_BYTES,
    current: () => storage.getStore(),
    async run(name, context, handler) {
      const now = performance.now();
      const toolRecent = byTool.get(name) ?? [];
      byTool.set(name, toolRecent);
      prune(recent, now);
      prune(toolRecent, now);
      if (recent.length >= limits.MCP_MAX_CALLS_PER_MINUTE
        || toolRecent.length >= limits.MCP_MAX_TOOL_CALLS_PER_MINUTE) {
        return refractErrorResponse(failure('MCP_RATE_LIMITED'));
      }
      // Authorized invocations count even when the concurrency gate rejects them.
      recent.push(now);
      toolRecent.push(now);
      if (active >= limits.MCP_MAX_CONCURRENT_CALLS) {
        return refractErrorResponse(failure('MCP_CONCURRENCY_LIMIT'));
      }
      const controller = new AbortController();
      const deadline = now + limits.MCP_TOOL_TIMEOUT_MS;
      let stopped;
      let requests = 0;
      let bytes = 0;
      let closed = false;
      const finalizers = [];
      const stop = code => {
        stopped ??= failure(code);
        controller.abort(stopped);
        return stopped;
      };
      const check = () => {
        if (stopped) throw stopped;
        if (closed) throw stop('REQUEST_CANCELLED');
        if (performance.now() >= deadline) throw stop('MCP_TIME_BUDGET_EXCEEDED');
      };
      const state = {
        signal: controller.signal,
        onFinalize(fn) { finalizers.push(fn); },
        check,
        remainingMs: () => Math.max(0, deadline - performance.now()),
        canRequest: () => requests < limits.MCP_MAX_UPSTREAM_REQUESTS,
        beforeRequest() {
          check();
          if (++requests > limits.MCP_MAX_UPSTREAM_REQUESTS) throw stop('MCP_REQUEST_BUDGET_EXCEEDED');
        },
        consumeBytes(size, responseBytes) {
          check();
          if (responseBytes > limits.MCP_MAX_RESPONSE_BYTES) throw stop('MCP_RESPONSE_TOO_LARGE');
          bytes += size;
          if (bytes > limits.MCP_MAX_UPSTREAM_BYTES) throw stop('MCP_UPSTREAM_BYTES_EXCEEDED');
        },
      };
      // No AbortSignal.any dependency: compatible with every supported Node 20.
      const incoming = [...new Set([context?.mcpReq?.signal, context?.signal].filter(Boolean))];
      const onCancel = () => stop('REQUEST_CANCELLED');
      for (const signal of incoming) {
        signal.addEventListener('abort', onCancel, { once: true });
        if (signal.aborted) onCancel();
      }
      const timer = setTimeout(() => stop('MCP_TIME_BUDGET_EXCEEDED'), limits.MCP_TOOL_TIMEOUT_MS);
      let onAbort;
      const aborted = new Promise((_, reject) => {
        onAbort = () => reject(stopped);
        controller.signal.addEventListener('abort', onAbort, { once: true });
        if (controller.signal.aborted) onAbort();
      });
      active++;
      const work = storage.run(state, async () => {
        check();
        // The SDK request is a plain object with closure-based methods, and its
        // legacy shim copies it the same way. Adapt both handler conventions.
        const mcpReq = context?.mcpReq && { ...context.mcpReq, signal: controller.signal };
        return handler({ ...context, mcpReq, signal: controller.signal });
      });
      // A timed-out uncooperative handler keeps its slot until it really exits.
      // Its ALS state is closed below, preventing any later upstream request.
      work.then(() => { active--; }, () => { active--; });
      try {
        const result = await Promise.race([work, aborted]);
        check();
        if (Buffer.byteLength(JSON.stringify(result), 'utf8') > limits.MCP_MAX_RESULT_BYTES) {
          throw stop('MCP_RESULT_TOO_LARGE');
        }
        check();
        let hiddenWrite = false;
        for (const finalize of finalizers) hiddenWrite = finalize(!result?.isError) || hiddenWrite;
        if (hiddenWrite && result?.isError && result.structuredContent) {
          markUncertain(result.structuredContent);
          result.content = [{ type: 'text', text: JSON.stringify(result.structuredContent) }];
        }
        return result;
      } catch (error) {
        for (const finalize of finalizers) finalize(false, stopped ?? error);
        return refractErrorResponse(stopped ?? error);
      } finally {
        closed = true;
        clearTimeout(timer);
        for (const signal of incoming) signal.removeEventListener('abort', onCancel);
        controller.signal.removeEventListener('abort', onAbort);
      }
    },
  });
}
