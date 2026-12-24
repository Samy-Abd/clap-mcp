import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createRequestBudgets } from '../src/request-budgets.js';
import { failed } from './fixtures/error-body.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const token = 'budget-test-refract-token';
const httpToken = 'budget-test-http-token-synthetic-secret-0123456789';
const keys = ['MCP_MAX_CALLS_PER_MINUTE', 'MCP_MAX_TOOL_CALLS_PER_MINUTE', 'MCP_MAX_CONCURRENT_CALLS',
  'MCP_TOOL_TIMEOUT_MS', 'MCP_MAX_UPSTREAM_REQUESTS', 'MCP_MAX_UPSTREAM_BYTES', 'MCP_MAX_RESPONSE_BYTES', 'MCP_MAX_RESULT_BYTES'];

async function connect(t, transport, scenario = 'normal', config = {}) {
  const env = { ...process.env };
  for (const key of [...keys, 'MCP_TOOL_PROFILE', 'MCP_EXPORT_DATASETS', 'MCP_HTTP_HOST']) delete env[key];
  Object.assign(env, { MCP_TOOL_PROFILE: 'full', REFRACT_TOKEN: token, MCP_HTTP_TOKEN: httpToken, PORT: '0',
    REFRACT_BUDGET_SCENARIO: scenario, ...config });
  const args = ['--import', './test/fixtures/request-budgets-fetch.js'];
  const client = new Client({ name: 'budget-tests', version: '1' });
  t.after(() => client.close());
  if (transport === 'stdio') {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: [...args, 'src/index.js'], cwd: root, env, stderr: 'ignore' }));
    return client;
  }
  const child = spawn(process.execPath, [...args, 'src/http.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'] });
  const closed = once(child, 'close');
  t.after(async () => { child.kill(); await closed; });
  let diagnostics = '';
  const listening = new Promise(resolve => {
    child.stderr.setEncoding('utf8').on('data', chunk => {
      diagnostics += chunk;
      const match = /listening on http:\/\/127\.0\.0\.1:(\d+)\/mcp/.exec(diagnostics);
      if (match) resolve(new URL(`http://127.0.0.1:${match[1]}/mcp`));
    });
  });
  const endpoint = await Promise.race([listening, closed.then(() => { throw new Error(diagnostics); })]);
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { authorization: `Bearer ${httpToken}` } },
  }));
  return client;
}

const call = (client, name = 'get_library', args = {}, options) => client.callTool({ name, arguments: args }, options);
function error(result, code) {
  assert.equal(result.isError, true, JSON.stringify(result));
  assert.deepEqual(result.structuredContent, failed({ code }));
  assert.deepEqual(JSON.parse(result.content[0].text), failed({ code }));
  assert.ok(!JSON.stringify(result).includes(token));
}
async function stats(client) {
  const result = await call(client, 'get_stats');
  assert.ok(!result.isError, result.content[0]?.text);
  return result.structuredContent.data;
}

async function waitForConcurrencyLimit(client, message) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const result = await call(client, 'get_stats');
    if (result.isError) {
      assert.deepEqual(result.structuredContent, failed({ code: 'MCP_CONCURRENCY_LIMIT' }));
      return;
    }
    await delay(40);
  }
  assert.fail(message);
}

async function statsAfterSlotRelease(client) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const result = await call(client, 'get_stats');
    if (!result.isError) return result.structuredContent.data;
    assert.deepEqual(result.structuredContent, failed({ code: 'MCP_CONCURRENCY_LIMIT' }));
    await delay(40);
  }
  assert.fail('cancelled invocation did not release its concurrency slot within 2 seconds');
}

test('budget configuration rejects invalid values without echoing credentials', () => {
  for (const key of keys) {
    for (const invalid of ['', '0', '-1', '1.1', 'Infinity', ' 2', token, 1, '999999999999999999']) {
      assert.throws(() => createRequestBudgets({ [key]: invalid }), e => e.message.includes(key) && !e.message.includes(token));
    }
  }
});

for (const transport of ['stdio', 'http']) {
  test(`${transport}: request budget counts every page, retains filters and returns no partial library`, { timeout: 10000 }, async t => {
    const client = await connect(t, transport, 'pages', { MCP_MAX_UPSTREAM_REQUESTS: '2', REFRACT_CHECK_FILTERS: '1' });
    error(await call(client, 'get_library', { type: 'movie', anime: false, sort_by: 'title' }), 'MCP_REQUEST_BUDGET_EXCEEDED');
    assert.equal((await stats(client)).movies.watched, 2);
  });

  for (const name of ['get_analytics', 'export_data']) {
    test(`${transport}: ${name} fails explicitly without partial data`, { timeout: 10000 }, async t => {
      const client = await connect(t, transport, 'pages', { MCP_MAX_UPSTREAM_REQUESTS: '2' });
      error(await call(client, name, name === 'get_analytics' ? { media_type: 'movie' } : {}), 'MCP_REQUEST_BUDGET_EXCEEDED');
      assert.equal((await stats(client)).movies.watched, 2);
    });
  }

  test(`${transport}: stream cap measures UTF-8 bytes before JSON parsing and cancels body`, { timeout: 10000 }, async t => {
    const client = await connect(t, transport, 'large-response', { MCP_MAX_RESPONSE_BYTES: '500' });
    error(await call(client), 'MCP_RESPONSE_TOO_LARGE');
    assert.ok((await stats(client)).shows.episodes_watched >= 1);
  });

  test(`${transport}: aggregate bytes span multiple pages`, { timeout: 10000 }, async t => {
    const client = await connect(t, transport, 'aggregate', { MCP_MAX_RESPONSE_BYTES: '400', MCP_MAX_UPSTREAM_BYTES: '500' });
    error(await call(client, 'get_library', { sort_by: 'title' }), 'MCP_UPSTREAM_BYTES_EXCEEDED');
    assert.equal((await stats(client)).movies.watched, 3);
  });

  test(`${transport}: result cap includes structured and text copies`, { timeout: 10000 }, async t => {
    const client = await connect(t, transport, 'result', { MCP_MAX_RESULT_BYTES: '500' });
    error(await call(client), 'MCP_RESULT_TOO_LARGE');
  });

  for (const scenario of ['slow-headers', 'slow-body', 'retry-delay']) {
    test(`${transport}: elapsed budget aborts ${scenario}`, { timeout: 10000 }, async t => {
      const client = await connect(t, transport, scenario, { MCP_TOOL_TIMEOUT_MS: '50' });
      error(await call(client, 'get_library', { type: 'movie' }), 'MCP_TIME_BUDGET_EXCEEDED');
      // The 429 pause of one second applies to every later request.
      await delay(scenario === 'retry-delay' ? 1000 : 20);
      const observed = await stats(client);
      assert.equal(observed.movies.watched, 1);
      assert.ok(observed.shows.episodes_watched >= 1);
    });
  }

  test(`${transport}: per-tool rate gate permits a different tool`, { timeout: 10000 }, async t => {
    const client = await connect(t, transport, 'normal', { MCP_MAX_TOOL_CALLS_PER_MINUTE: '1' });
    assert.ok(!(await call(client)).isError);
    error(await call(client), 'MCP_RATE_LIMITED');
    assert.equal((await stats(client)).movies.watched, 1);
  });

  test(`${transport}: process rate gate is shared across tool/server instances`, { timeout: 10000 }, async t => {
    const client = await connect(t, transport, 'normal', { MCP_MAX_CALLS_PER_MINUTE: '1' });
    assert.ok(!(await call(client)).isError);
    error(await call(client, 'get_stats'), 'MCP_RATE_LIMITED');
  });

  test(`${transport}: concurrency rejection does not reach Refract and slot is released`, { timeout: 10000 }, async t => {
    const client = await connect(t, transport, 'concurrent', { MCP_MAX_CONCURRENT_CALLS: '1' });
    const first = call(client);
    await delay(60);
    error(await call(client, 'get_stats'), 'MCP_CONCURRENCY_LIMIT');
    assert.ok(!(await first).isError);
    assert.equal((await stats(client)).movies.watched, 1);
  });

  for (const limit of ['1', '2']) {
    test(`${transport}: 429 retry consumes another request (${limit} allowed)`, { timeout: 10000 }, async t => {
      const client = await connect(t, transport, 'retry', { MCP_MAX_UPSTREAM_REQUESTS: limit });
      const result = await call(client, 'get_library', { type: 'movie' });
      if (limit === '1') error(result, 'MCP_REQUEST_BUDGET_EXCEEDED');
      else assert.ok(!result.isError, result.content[0]?.text);
      assert.equal((await stats(client)).movies.watched, Number(limit));
    });
  }

  test(`${transport}: get_changes keeps opaque empty-page cursor and route cap`, { timeout: 10000 }, async t => {
    const client = await connect(t, transport);
    const result = await call(client, 'get_changes', { cursor: 'opaque_input-123', limit: 10000 });
    assert.deepEqual(result.structuredContent, { data: [], next_cursor: 'opaque_output-456', has_more: false });
  });

  test(`${transport}: original Refract problem and request_id survive budgets`, { timeout: 10000 }, async t => {
    const client = await connect(t, transport, 'problem');
    const result = await call(client, 'get_changes', { cursor: 'opaque_input-123' });
    assert.equal(result.isError, true);
    assert.deepEqual(result.structuredContent, failed({ code: 'SYNC_RESET_REQUIRED', request_id: 'budget-410', full_sync_required: true }));
  });

  test(`${transport}: streamed JSON preserves UTF-8 BOM handling`, { timeout: 10000 }, async t => {
    const client = await connect(t, transport, 'bom');
    assert.ok(!(await call(client)).isError);
  });
}

test('stdio: MCP cancellation reaches legacy handler fetch and stream and releases slot', { timeout: 10000 }, async t => {
  for (const scenario of ['slow-headers', 'slow-body']) {
    const client = await connect(t, 'stdio', scenario, { MCP_MAX_CONCURRENT_CALLS: '1' });
    const controller = new AbortController();
    const pending = call(client, 'get_library', {}, { signal: controller.signal });
    const rejected = assert.rejects(pending, /cancelled|aborted/i);
    await waitForConcurrencyLimit(client, 'invocation did not occupy its concurrency slot within 2 seconds');
    controller.abort();
    await rejected;
    const observed = await statsAfterSlotRelease(client);
    assert.equal(observed.movies.watched, 1);
    assert.ok(observed.shows.episodes_watched >= 1);
  }
});
