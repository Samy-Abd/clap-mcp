import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect } from './fixtures/stdio-client.js';
import { createDeleteListRegistration } from '../src/delete-list.js';
const call = (client, args) => client.callTool({ name: 'delete_list', arguments: args });
const read = result => JSON.parse(result.content[0].text);
const preview = async (client, id) => ({ id, confirm: true, confirmation_id: read(await call(client, { id })).data.confirmation_id });

test('delete_list discovery, strict validation and local preview', async t => {
  const client = await connect(t, 'delete-list-validation');
  const tool = (await client.listTools()).tools.find(x => x.name === 'delete_list');
  assert.equal(tool.annotations.destructiveHint, true);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.equal(tool.inputSchema.properties.confirm.default, false);
  for (const args of [{}, { id: '' }, { id: 'a/b' }, { id: 'a'.repeat(65) }, { id: 'a', confirm: 'true' }, { id: 'a', confirmation_id: 'a'.repeat(65) }, { id: 'a', extra: 1 }]) assert.equal((await call(client, args)).isError, true);
  for (const id of ['a', 'a'.repeat(64)]) {
    const result = await call(client, { id });
    assert.deepEqual(result.structuredContent, read(result));
    assert.equal(read(result).data.id, id);
    assert.match(read(result).data.message, /toutes ses entrées/);
    assert.equal(read(result).data.confirmation_required, true);
  }
  assert.equal(read(await call(client, { id: 'a', confirm: true })).code, 'INVALID_CONFIRMATION');
});

test('delete_list binds confirmation, consumes once and handles 204 including absent', async t => {
  const client = await connect(t, 'delete-list-success');
  for (const id of ['retry', 'absent', 'list_weekend']) {
    const args = await preview(client, id);
    assert.equal(read(await call(client, { ...args, id: 'other' })).code, 'INVALID_CONFIRMATION');
    const result = await call(client, args);
    assert.deepEqual(read(result), { data: { id, deleted: true } });
    assert.deepEqual(result.structuredContent, read(result));
    assert.equal(read(await call(client, args)).code, 'INVALID_CONFIRMATION');
  }
  const scope = await preview(client, 'scope');
  const error = read(await call(client, scope));
  assert.equal(error.code, 'INSUFFICIENT_SCOPE');
  assert.equal(error.request_id, 'list/request');
  assert.equal(read(await call(client, scope)).code, 'INVALID_CONFIRMATION');
  assert.equal(read(await call(client, await preview(client, 'wrong'))).code, 'INVALID_RESPONSE');
});

test('delete_list expiration, bounded store and isolation prevent writes', async t => {
  t.mock.method(Date, 'now', () => 1000);
  const client = { deleteList() { assert.fail('Unexpected write'); } };
  let handler;
  createDeleteListRegistration(client)({ registerTool(name, config, callback) { handler = callback; } });
  const first = read(await handler({ id: 'a' }, {})).data.confirmation_id;
  Date.now.mock.mockImplementation(() => 601000);
  assert.equal(read(await handler({ id: 'a', confirm: true, confirmation_id: first }, {})).code, 'INVALID_CONFIRMATION');
  const oldest = read(await handler({ id: 'a' }, {})).data.confirmation_id;
  for (let i = 0; i < 256; i++) await handler({ id: 'a' }, {});
  assert.equal(read(await handler({ id: 'a', confirm: true, confirmation_id: oldest }, {})).code, 'INVALID_CONFIRMATION');
  let other;
  createDeleteListRegistration(client)({ registerTool(name, config, callback) { other = callback; } });
  const fresh = read(await handler({ id: 'a' }, {})).data.confirmation_id;
  assert.equal(read(await other({ id: 'a', confirm: true, confirmation_id: fresh }, {})).code, 'INVALID_CONFIRMATION');
});
