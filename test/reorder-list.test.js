import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, token } from './fixtures/stdio-client.js';
const call = (client, args) => client.callTool({ name: 'reorder_list', arguments: args });

test('reorder_list exposes a strict schema and rejects invalid sets before API access', { timeout: 10000 }, async t => {
  const client = await connect(t, 'reorder-list-invalid-arguments');
  const tool = (await client.listTools()).tools.find(tool => tool.name === 'reorder_list');
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required, ['id', 'ids']);
  assert.match(tool.description, /lists:write/);
  assert.equal(tool.annotations.destructiveHint, false);
  for (const fields of [{ id: '' }, { id: 'a'.repeat(65) }, { id: '../x' }, { ids: [] }, { ids: Array.from({ length: 20001 }, (_, i) => `m_${i}`) }, { ids: ['m', 'm'] }, { ids: [''] }, { ids: ['a'.repeat(65)] }, { ids: ['../x'] }, { ids: [1] }, { ids: null }, { extra: true }, { confirm: true }]) {
    const result = await call(client, { id: 'list_weekend', ids: ['s_z', 'm_a'], ...fields });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  assert.equal((await call(client, {})).isError, true);
});
for (const [scenario, ids, expected] of [
  ['success', ['s_z', 'm_a']], ['one', ['a'.repeat(64)]],
  ['max', Array.from({ length: 20000 }, (_, i) => `m_${i}`)], ['retry', ['s_z', 'm_a']],
  ['stale', ['s_z', 'm_a'], { code: 'CONFLICT', detail: 'stale_item_set', request_id: 'order/409' }],
  ['smart', ['s_z', 'm_a'], { code: 'SMART_LIST_UNSUPPORTED', request_id: 'order/422' }],
  ['invalid', ['s_z', 'm_a'], { code: 'INVALID_RESPONSE' }],
]) test(`reorder_list ${scenario}`, { timeout: 10000 }, async t => {
  const client = await connect(t, `reorder-list-${scenario}`);
  const result = await call(client, { id: 'list_weekend', ids });
  assert.equal(Boolean(result.isError), Boolean(expected), result.content[0]?.text);
  assert.deepEqual(result.structuredContent, expected ?? { data: { id: 'list_weekend', ids } });
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
});
