import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createRefractClient } from '../src/refract-client.js';
import { createQuotaLimiter } from '../src/refract-quota.js';
import { createRequestBudgets } from '../src/request-budgets.js';

const token = 'quota-test-token';
const stats = () => Response.json({ ok: true });
const rateLimited = seconds => Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'Retry-After': String(seconds) } });

// Real budgets and client, with a short window so that waits stay quick.
function setup({ limit = 1, windowMs = 150, timeout, fetchImpl }) {
  const budgets = createRequestBudgets(timeout ? { MCP_TOOL_TIMEOUT_MS: String(timeout) } : {});
  const quota = createQuotaLimiter({ limit, windowMs });
  const client = createRefractClient({ token, fetchImpl, budgets: { current: budgets.current, quota } });
  const run = (handler, context = {}) => budgets.run('get_stats', context, async () => ({ structuredContent: { data: await handler() }, content: [] }));
  return { client, quota, run };
}

test('configuration defaults to 110 requests and rejects invalid values', () => {
  const { quota } = createRequestBudgets({});
  for (let i = 0; i < 110; i++) assert.equal(quota.acquire(), undefined);
  const controller = new AbortController();
  const waiting = quota.acquire({ signal: controller.signal });
  assert.ok(waiting);
  controller.abort();
  for (const invalid of ['0', '-1', '1.5', '', '1000001']) {
    assert.throws(() => createRequestBudgets({ MCP_REFRACT_REQUESTS_PER_MINUTE: invalid }), /MCP_REFRACT_REQUESTS_PER_MINUTE/);
  }
  return assert.rejects(waiting);
});

test('waiters leave in arrival order inside the sliding window; cancelled ones are skipped', async () => {
  const quota = createQuotaLimiter({ limit: 2, windowMs: 100 });
  const started = performance.now();
  quota.acquire();
  quota.acquire();
  const order = [];
  const controller = new AbortController();
  const first = quota.acquire().then(() => order.push('first'));
  const cancelled = quota.acquire({ signal: controller.signal });
  const second = quota.acquire().then(() => order.push('second'));
  const third = quota.acquire().then(() => order.push('third'));
  controller.abort();
  await assert.rejects(cancelled);
  await Promise.all([first, second]);
  assert.ok(performance.now() - started >= 99);
  assert.deepEqual(order, ['first', 'second']);
  await third;
  assert.ok(performance.now() - started >= 199);
});

test('a wait longer than the deadline fails at once and sends nothing', async () => {
  let sends = 0;
  const { client, run } = setup({ windowMs: 60_000, timeout: 1000, fetchImpl: async () => { sends++; return stats(); } });
  await run(() => client.stats());
  const started = performance.now();
  const result = await run(() => client.stats());
  assert.equal(result.structuredContent.code, 'MCP_UPSTREAM_QUOTA');
  assert.ok(result.structuredContent.retry_after_seconds >= 59);
  assert.ok(performance.now() - started < 500);
  assert.equal(sends, 1);
});

test('a refused write is not reported as uncertain and keeps no idempotency state', async () => {
  const keys = [];
  const { client, run } = setup({ windowMs: 100, timeout: 40, fetchImpl: async (_url, options) => {
    keys.push(options.headers['idempotency-key']);
    return Response.json({ result: 'watched', play: null }, { status: 201 });
  } });
  await run(() => client.logMovieWatch('m_a'));
  const refused = await run(() => client.logMovieWatch('m_b'));
  assert.equal(refused.structuredContent.code, 'MCP_UPSTREAM_QUOTA');
  assert.equal(refused.structuredContent.uncertain, undefined);
  assert.equal(keys.length, 1);
  await delay(120);
  await run(() => client.logMovieWatch('m_b'));
  assert.equal(keys.length, 2);
});

test('a 429 delays every request of the process', async () => {
  const times = [];
  const { client, run } = setup({ limit: 100, timeout: 5000, fetchImpl: async () => {
    times.push(performance.now());
    return times.length === 1 ? rateLimited(1) : stats();
  } });
  const first = run(() => client.stats());
  await delay(30);
  const second = run(() => client.stats());
  await Promise.all([first, second]);
  assert.equal(times.length, 3);
  assert.ok(times[1] - times[0] >= 999 && times[2] - times[0] >= 999);
});

test('a 429 delay beyond the deadline blocks later requests without sending them', async () => {
  let sends = 0;
  const { client, run } = setup({ limit: 100, timeout: 2000, fetchImpl: async () => { sends++; return rateLimited(120); } });
  assert.equal((await run(() => client.stats())).structuredContent.code, 'RATE_LIMITED');
  const second = await run(() => client.logMovieWatch('m_a'));
  assert.equal(second.structuredContent.code, 'MCP_UPSTREAM_QUOTA');
  assert.equal(second.structuredContent.uncertain, undefined);
  assert.equal(sends, 1);
});

test('a retry refused by the quota after a 429 does not make the write uncertain', async () => {
  const { client, quota, run } = setup({ limit: 100, timeout: 3000, fetchImpl: async () => {
    // Another request extends the shared pause while this one waits to retry.
    setTimeout(() => quota.block(60), 100);
    return rateLimited(1);
  } });
  const result = await run(() => client.logMovieWatch('m_a'));
  assert.equal(result.structuredContent.code, 'MCP_UPSTREAM_QUOTA');
  assert.equal(result.structuredContent.uncertain, undefined);
});

test('cancellation while queued sends nothing', async () => {
  let sends = 0;
  const { client, run } = setup({ windowMs: 60_000, fetchImpl: async () => { sends++; return stats(); } });
  await run(() => client.stats());
  const controller = new AbortController();
  // Outside an invocation there is no deadline: only cancellation ends the wait.
  const pending = client.stats({ signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { code: 'REQUEST_CANCELLED' });
  assert.equal(sends, 1);
});

test('a write guard is evaluated after the quota wait, right before the send', async () => {
  for (const allowed of [true, false]) {
    const events = [];
    const { client, run } = setup({ windowMs: 100, timeout: 5000, fetchImpl: async (_url, options) => {
      events.push(options.method);
      return options.method === 'DELETE' ? new Response(null, { status: 204 }) : stats();
    } });
    await run(() => client.stats());
    const started = performance.now();
    const result = await run(async () => {
      await client.removeFromLibrary('m_a', { beforeRetry: async () => {
        events.push('guard');
        assert.ok(performance.now() - started >= 90);
        return allowed;
      } });
      return 'removed';
    });
    assert.deepEqual(events, allowed ? ['GET', 'guard', 'DELETE'] : ['GET', 'guard']);
    assert.equal(result.structuredContent.code, allowed ? undefined : 'MCP_PRECONDITION_CHANGED');
  }
});

test('a guard that reads Refract queues its own request, then the write leaves', async () => {
  const events = [];
  const { client, run } = setup({ limit: 2, windowMs: 100, timeout: 5000, fetchImpl: async (_url, options) => {
    events.push(options.method);
    return options.method === 'DELETE' ? new Response(null, { status: 204 }) : stats();
  } });
  await run(() => client.stats());
  await run(() => client.stats());
  await run(async () => {
    await client.removeFromLibrary('m_a', { beforeRetry: async () => { await client.stats(); return true; } });
    return 'removed';
  });
  assert.deepEqual(events, ['GET', 'GET', 'GET', 'DELETE']);
});

test('an immediate write does not evaluate its retry guard', async () => {
  const { client, run } = setup({ fetchImpl: async () => new Response(null, { status: 204 }) });
  const result = await run(async () => {
    await client.removeFromLibrary('m_a', { beforeRetry: () => assert.fail('guard must not run') });
    return 'removed';
  });
  assert.equal(result.structuredContent.data, 'removed');
});

test('un Retry-After aberrant ne bloque pas plus d’une heure', async () => {
  const quota = createQuotaLimiter({ limit: 10 });
  quota.block(10 * 24 * 3600);
  await assert.rejects(Promise.resolve(quota.acquire({ remainingMs: () => 1000 })), error => {
    assert.equal(error.code, 'MCP_UPSTREAM_QUOTA');
    assert.ok(error.retryAfterSeconds > 3500 && error.retryAfterSeconds <= 3600, String(error.retryAfterSeconds));
    return true;
  });
});
