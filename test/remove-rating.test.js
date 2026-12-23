import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect } from './fixtures/stdio-client.js';
const call = (client, args) => client.callTool({ name: 'remove_rating', arguments: args });
const read = result => JSON.parse(result.content[0].text);
const preview = async (client, args) => ({ ...args, confirm: true, confirmation_id: read(await call(client, args)).data.confirmation_id });
test('remove_rating validates and previews without calling Refract', async t => {
  const client = await connect(t, 'remove-rating-validation');
  const tool = (await client.listTools()).tools.find(x => x.name === 'remove_rating');
  assert.equal(tool.annotations.destructiveHint, true);
  assert.equal(tool.inputSchema.additionalProperties, false);
  for (const args of [{}, { target: 'game', id: 'a' }, { target: 'movie', id: 'a', season: 0 }, { target: 'episode', id: 'a', season: 0 }, { target: 'movie', id: 'a/b' }]) assert.equal((await call(client, args)).isError, true);
  assert.ok((await preview(client, { target: 'movie', id: 'a' })).confirmation_id);
});
test('remove_rating binds one-use confirmation and deletes each target', async t => {
  const client = await connect(t, 'remove-rating-success');
  for (const args of [{ target: 'movie', id: 'retry' }, { target: 'show', id: 'absent' }, { target: 'episode', id: 'show', season: 0, number: 2 }]) {
    const confirmed = await preview(client, args);
    assert.equal(read(await call(client, { ...confirmed, id: 'other' })).code, 'INVALID_CONFIRMATION');
    assert.deepEqual(read(await call(client, confirmed)), { data: { ...args, removed: true } });
    assert.equal(read(await call(client, confirmed)).code, 'INVALID_CONFIRMATION');
  }
  for (const [id, code] of [['scope', 'INSUFFICIENT_SCOPE'], ['wrong', 'INVALID_RESPONSE']]) assert.equal(read(await call(client, await preview(client, { target: 'movie', id }))).code, code);
});
