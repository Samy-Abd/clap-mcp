import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, token } from './fixtures/stdio-client.js';
const movie = { type: 'movie_play', play_id: 'play_retry' };
const episode = { type: 'episode_watch', show_id: 's_a', season: 0, number: 2 };
const call = (client, args) => client.callTool({ name: 'remove_watch', arguments: args });
function read(result, error = false) {
  assert.equal(Boolean(result.isError), error, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}
async function preview(client, target) {
  const { data } = read(await call(client, target));
  assert.equal(data.confirmation_required, true);
  assert.match(data.message, /confirmation explicite/);
  assert.ok(data.confirmation_id);
  return { ...target, confirm: true, confirmation_id: data.confirmation_id };
}
test('remove_watch discovery, strict validation and previews never fetch', { timeout: 10000 }, async t => {
  const client = await connect(t, 'remove-watch-validation');
  const tool = (await client.listTools()).tools.find(x => x.name === 'remove_watch');
  assert.ok(tool.description.includes('history:write'));
  assert.equal(tool.annotations.destructiveHint, true);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.equal(tool.inputSchema.properties.confirm.default, false);
  for (const args of [{}, { ...movie, type: 'show_rewatch' }, { type: 'movie_play' }, { ...movie, show_id: 's_a' }, { ...episode, play_id: 'p' }, { ...episode, number: undefined }, { ...movie, play_id: 'a/b' }, { ...movie, play_id: 'a'.repeat(65) }, { ...episode, show_id: '' }, { ...episode, season: -1 }, { ...episode, season: 10001 }, { ...episode, season: 1.5 }, { ...episode, number: 0 }, { ...episode, number: 100001 }, { ...movie, confirm: 'true' }, { ...movie, extra: true }]) {
    assert.equal((await call(client, args)).isError, true, JSON.stringify(args));
  }
  await preview(client, movie);
  await preview(client, episode);
  await preview(client, { ...episode, season: 10000, number: 100000 });
  assert.equal(read(await call(client, { ...movie, confirm: true }), true).code, 'INVALID_CONFIRMATION');
  read(await client.callTool({ name: 'get_stats', arguments: {} }));
});
test('remove_watch binds confirmation, rejects replay, retries and accepts absence without body', { timeout: 10000 }, async t => {
  const client = await connect(t, 'remove-watch-success');
  const confirmed = await preview(client, movie);
  for (const target of [{ ...movie, play_id: 'play_other' }, episode]) {
    assert.equal(read(await call(client, { ...target, confirm: true, confirmation_id: confirmed.confirmation_id }), true).code, 'INVALID_CONFIRMATION');
  }
  assert.deepEqual(read(await call(client, confirmed)), { data: { ...movie, removed: true } });
  assert.equal(read(await call(client, confirmed), true).code, 'INVALID_CONFIRMATION');
  for (let i = 0; i < 2; i++) assert.deepEqual(read(await call(client, await preview(client, episode))), { data: { ...episode, removed: true } });
  read(await client.callTool({ name: 'get_stats', arguments: {} }));
});
test('remove_watch preserves safe conflict details and request id, filters secrets and rejects 200', { timeout: 10000 }, async t => {
  const client = await connect(t, 'remove-watch-errors');
  for (const [play_id, expected] of [
    ['play_first', { code: 'CONFLICT', detail: 'remove_rewatches_first', request_id: 'watch/request' }],
    ['play_import', { code: 'CONFLICT', detail: 'unlisted_rewatches', request_id: 'watch/request' }],
    ['play_secret', { code: 'CONFLICT', request_id: 'watch/request' }],
    ['play_scope', { code: 'INSUFFICIENT_SCOPE', request_id: 'watch/request' }],
    ['play_wrong', { code: 'INVALID_RESPONSE' }],
  ]) {
    const confirmed = await preview(client, { type: 'movie_play', play_id });
    assert.deepEqual(read(await call(client, confirmed), true), expected);
    assert.equal(read(await call(client, confirmed), true).code, 'INVALID_CONFIRMATION');
  }
});
