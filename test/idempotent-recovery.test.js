import test from 'node:test';
import assert from 'node:assert/strict';
import { createRefractClient } from '../src/refract-client.js';
import { createRequestBudgets } from '../src/request-budgets.js';
import { refractErrorResponse } from '../src/tool-response.js';
import { failed } from './fixtures/error-body.js';

const token = 'secret-token';
const key = '12345678-1234-4234-8234-123456789abc';
const success = () => Response.json({ result: 'duplicate', play: null }, { status: 201 });
const call = (client, id = 'm_a', options = {}) => client.logMovieWatch(id, options);
const fail = async promise => { try { await promise; assert.fail('expected error'); } catch (error) { return error; } };

test('uncertain generated POST is replayed with exactly the same body and key; success releases it', async () => {
  const requests = [];
  const client = createRefractClient({ token, fetchImpl: async (url, opts) => {
    requests.push({ url, body: opts.body, key: opts.headers['idempotency-key'] });
    if (requests.length === 1) throw Error('network');
    return success();
  } });
  const error = await fail(call(client));
  assert.deepEqual(refractErrorResponse(error).structuredContent, failed({ code: 'NETWORK_ERROR', uncertain: true }));
  await call(client, 'm_b');
  await call(client);
  await call(client);
  assert.deepEqual(requests[0], requests[2]);
  assert.notEqual(requests[0].key, requests[1].key);
  assert.notEqual(requests[0].key, requests[3].key);
});

test('concurrent identical POST is blocked, and uncertain server and malformed results remain replayable', async () => {
  let release;
  const seen = [];
  const client = createRefractClient({ token, fetchImpl: async (_url, opts) => {
    seen.push(opts.headers['idempotency-key']);
    if (seen.length === 1) { await new Promise(resolve => { release = resolve; }); return Response.json({ code: 'UNAVAILABLE', request_id: 'req-1' }, { status: 503 }); }
    if (seen.length === 2) return Response.json({ unexpected: true }, { status: 201 });
    return success();
  } });
  const first = call(client);
  const concurrent = await fail(call(client));
  assert.equal(concurrent.code, 'OPERATION_IN_PROGRESS');
  assert.equal(concurrent.uncertain, true);
  release();
  const error = await fail(first);
  assert.deepEqual(refractErrorResponse(error).structuredContent, failed({ code: 'UNAVAILABLE', request_id: 'req-1', uncertain: true }));
  const malformed = await fail(call(client, 'm_a', { validate: value => value.result === 'duplicate' }));
  assert.equal(malformed.uncertain, true);
  await call(client);
  assert.equal(new Set(seen).size, 1);
});

test('definite refusal releases the generated key and explicit keys stay opaque', async () => {
  const seen = [];
  const client = createRefractClient({ token, fetchImpl: async (_url, opts) => {
    seen.push(opts.headers['idempotency-key']);
    if (seen.length === 1) return Response.json({ code: 'WRITE_REFUSED' }, { status: 422 });
    if (seen.length === 3) throw Error('network');
    return success();
  } });
  assert.equal((await fail(call(client))).uncertain, undefined);
  await call(client);
  assert.notEqual(seen[0], seen[1]);
  assert.equal((await fail(call(client, 'm_a', { idempotencyKey: key }))).uncertain, true);
  await call(client, 'm_a', { idempotencyKey: key });
  assert.equal(seen[2], JSON.stringify(key));
  assert.equal(seen[3], seen[2]);
});

test('expired uncertain operation and full recovery table fail closed', async () => {
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    let requests = 0;
    const client = createRefractClient({ token, fetchImpl: async () => { requests++; throw Error('network'); } });
    for (let i = 0; i < 256; i++) await fail(call(client, `m_${i}`));
    assert.equal((await fail(call(client, 'm_overflow'))).code, 'IDEMPOTENCY_CAPACITY_REACHED');
    now += 24 * 60 * 60 * 1000;
    const expired = await fail(call(client, 'm_0'));
    assert.equal(expired.code, 'IDEMPOTENCY_WINDOW_EXPIRED');
    assert.equal(expired.uncertain, true);
    assert.equal(requests, 256);
  } finally { Date.now = originalNow; }
});

test('create list preserves generated key and exact body after an uncertain result and 429', async () => {
  const seen = [];
  const client = createRefractClient({ token, fetchImpl: async (_url, opts) => {
    seen.push([opts.headers['idempotency-key'], opts.body]);
    if (seen.length === 1) throw Error('network');
    if (seen.length === 2) return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'Retry-After': '0' } });
    return Response.json({ id: 'list_a' }, { status: 201 });
  } });
  assert.equal((await fail(client.createList({ name: 'Liste' }))).uncertain, true);
  await client.createList({ name: 'Liste' });
  assert.deepEqual(seen[0], seen[1]);
  assert.deepEqual(seen[1], seen[2]);
});

test('MCP deadline and result-size failures preserve recovery state', async () => {
  for (const mode of ['timeout', 'result-size']) {
    const budgets = createRequestBudgets(mode === 'timeout' ? { MCP_TOOL_TIMEOUT_MS: '20' } : { MCP_MAX_RESULT_BYTES: '20' });
    const seen = [];
    const client = createRefractClient({ token, budgets, fetchImpl: async (_url, opts) => {
      seen.push(opts.headers['idempotency-key']);
      if (mode === 'timeout' && seen.length === 1) return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true }));
      return success();
    } });
    const result = await budgets.run('log_watch', {}, async () => ({ structuredContent: { data: await call(client) }, content: [] }));
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.uncertain, true);
    // The budget may return before the aborted upstream promise has settled.
    await new Promise(resolve => setImmediate(resolve));
    await call(client);
    assert.equal(seen[0], seen[1]);
  }
});


test('Refract in-use response retains the generated key and problem identifier', async () => {
  const seen = [];
  const client = createRefractClient({ token, fetchImpl: async (_url, opts) => {
    seen.push(opts.headers['idempotency-key']);
    return seen.length === 1
      ? Response.json({ code: 'IDEMPOTENCY_KEY_IN_USE', request_id: 'req-in-use' }, { status: 409 })
      : success();
  } });
  const error = await fail(call(client));
  assert.deepEqual(refractErrorResponse(error).structuredContent, failed({ code: 'IDEMPOTENCY_KEY_IN_USE', request_id: 'req-in-use', uncertain: true }));
  await call(client);
  assert.equal(seen[0], seen[1]);
});

test('a POST refused by 429 is not uncertain when the call expires during the wait', async () => {
  const budgets = createRequestBudgets({ MCP_TOOL_TIMEOUT_MS: '100' });
  let requests = 0;
  const client = createRefractClient({ token, budgets, fetchImpl: async () => {
    requests += 1;
    return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'retry-after': '1' } });
  } });
  const result = await budgets.run('log_watch', {}, () => call(client));
  assert.equal(requests, 1);
  assert.deepEqual(result.structuredContent, failed({ code: 'MCP_TIME_BUDGET_EXCEEDED' }));
});
