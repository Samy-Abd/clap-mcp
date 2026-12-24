import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from './fixtures/stdio-client.js';
import { createRefractClient } from '../src/refract-client.js';

const unavailable = () => Response.json({ code: 'UNAVAILABLE', request_id: 'req-503' }, { status: 503, headers: { 'Retry-After': '0' } });

test('discovery advertises locally resolved schemas and descriptive titles', async t => {
  const client = await connect(t, 'unavailable-retry');
  const { tools } = await client.listTools();
  assert.equal(tools.length, 26);
  for (const tool of tools) {
    assert.ok(tool.title);
    if (['set_rating', 'set_status', 'update_list', 'reorder_list'].includes(tool.name)) assert.equal(tool.annotations.destructiveHint, true);
    for (const schema of [tool.inputSchema, tool.outputSchema].filter(Boolean)) {
      const visit = value => {
        if (!value || typeof value !== 'object') return;
        if (value.$ref) {
          assert.match(value.$ref, /^#\/(\$defs|definitions)\/[^/~%]+$/);
          const [, section, key] = value.$ref.split('/');
          assert.ok(schema[section]?.[key], `${tool.name}: ${value.$ref}`);
        }
        Object.values(value).forEach(visit);
      };
      visit(schema);
    }
  }
});

test('503 retries reads through MCP, and preserves the original error when request budget is exhausted', async t => {
  const client = await connect(t, 'unavailable-retry');
  assert.equal((await client.callTool({ name: 'get_changes', arguments: {} })).structuredContent.cursor, 'head');
  const limited = await connect(t, 'unavailable-budget', { env: { MCP_MAX_UPSTREAM_REQUESTS: '1' } });
  const result = await limited.callTool({ name: 'get_changes', arguments: {} });
  assert.equal(result.structuredContent.code, 'UNAVAILABLE');
  assert.equal(result.structuredContent.request_id, 'unavailable/1');
});

test('503 never retries writes or external ID resolution', async () => {
  let calls = 0;
  const client = createRefractClient({ token: 'test-token', fetchImpl: async () => { calls++; return unavailable(); } });
  await assert.rejects(client.searchByExternalId('tmdb', '123', 'movie'), { code: 'UNAVAILABLE', requestId: 'req-503' });
  assert.equal(calls, 1);
  await assert.rejects(client.setStatus('movie1', { status: 'planned' }), { code: 'UNAVAILABLE', requestId: 'req-503' });
  assert.equal(calls, 2);
});

test('503 respects delays, malformed headers, exhaustion and abort', async () => {
  for (const header of ['invalid', '61']) {
    let calls = 0;
    const client = createRefractClient({ token: 'test-token', fetchImpl: async () => {
      calls++;
      return Response.json({ code: 'UNAVAILABLE', request_id: 'first' }, { status: 503, headers: { 'Retry-After': header } });
    } });
    await assert.rejects(client.changes(), { code: 'UNAVAILABLE', requestId: 'first' });
    assert.equal(calls, 1);
  }
  let calls = 0;
  const client = createRefractClient({ token: 'test-token', fetchImpl: async () => {
    calls++;
    return Response.json({ code: 'UNAVAILABLE', request_id: `req-${calls}` }, { status: 503 });
  } });
  await assert.rejects(client.changes(), { code: 'UNAVAILABLE', requestId: 'req-2' });
  assert.equal(calls, 2);
  const controller = new AbortController();
  calls = 0;
  const aborting = createRefractClient({ token: 'test-token', fetchImpl: async () => {
    calls++;
    setTimeout(() => controller.abort(), 10);
    return Response.json({ code: 'UNAVAILABLE' }, { status: 503 });
  } });
  await assert.rejects(aborting.changes({ signal: controller.signal }), { code: 'REQUEST_CANCELLED' });
  assert.equal(calls, 1);
});
