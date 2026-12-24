import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, token } from './fixtures/stdio-client.js';
import { failed } from './fixtures/error-body.js';

const movie = { type: 'movie_play', play_id: 'play_retry' };
const episode = { type: 'episode_watch', show_id: 's_a', season: 0, number: 2 };
const capabilities = { elicitation: { form: {} } };
const key = 'confirm_watch_removal';
const acceptance = { action: 'accept', content: { confirm: true } };
const timeout = 10000;

function call(client, target, continuation, options) {
  return client.callTool({ name: 'remove_watch', arguments: target, ...continuation }, options);
}

function read(result, error = false) {
  assert.equal(Boolean(result.isError), error, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

function assertForm(params, target) {
  assert.equal(params.mode, 'form');
  assert.match(params.message, /Confirmez-vous/);
  if (target.type === 'movie_play') {
    assert.ok(params.message.includes(target.play_id));
    assert.match(params.message, target.play_id === 'play_retry'
      ? /^Titre Refract : "Le Film" \(film, 2022\), ID m_a\. Séance du 2026-10-25, revisionnage/
      : /^Titre et date de séance non vérifiés \(séance introuvable/);
    assert.match(params.message, /premier visionnage est conservé/);
    assert.match(params.message, /imports non datés à retirer dans l’application/);
    assert.match(params.message, /film revient à la liste à voir/);
  } else {
    assert.ok(params.message.startsWith(`Titre Refract : "Une Série" (série, 2020), ID ${target.show_id}. `), params.message);
    assert.ok(params.message.includes(`L’épisode ${target.number} de la saison ${target.season} (numérotation TMDB) de cette série`));
    assert.match(params.message, /marqué non vu/);
  }
  assert.ok(!params.requestedSchema.required?.includes("confirm"));
  assert.equal(params.requestedSchema.properties.confirm.type, 'boolean');
  assert.equal(params.requestedSchema.properties.confirm.default, undefined);
  assert.ok(!JSON.stringify(params).includes(token));
}

async function checkpoint(client) {
  read(await client.callTool({ name: 'get_stats', arguments: {} }));
}

test('remove_watch expects only the exact target and refuses legacy stdio without elicitation', { timeout }, async (t) => {
  const client = await connect(t, 'remove-watch-validation');
  const tool = (await client.listTools()).tools.find(({ name }) => name === 'remove_watch');
  assert.match(tool.description, /history:write.*formulaire MCP/);
  assert.equal(tool.annotations.destructiveHint, true);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ['number', 'play_id', 'season', 'show_id', 'type']);
  for (const target of [
    {}, { ...movie, type: 'show_rewatch' }, { type: 'movie_play' }, { ...movie, show_id: 's_a' },
    { ...episode, play_id: 'p' }, { ...episode, number: undefined }, { ...movie, play_id: 'a/b' },
    { ...movie, play_id: 'a'.repeat(65) }, { ...episode, show_id: '' }, { ...episode, season: -1 },
    { ...episode, season: 10001 }, { ...episode, season: 1.5 }, { ...episode, number: 0 },
    { ...episode, number: 100001 }, { ...movie, confirm: true }, { ...movie, confirmation_id: 'old' },
    { ...movie, extra: true },
  ]) {
    const result = await call(client, target);
    assert.equal(result.isError, true, JSON.stringify(target));
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  for (const target of [movie, episode]) {
    const result = await call(client, target);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /did not declare the required capability/);
  }
  await checkpoint(client);
});

test('remove_watch retries after Retry-After and accepts bodyless 204 only after legacy stdio approval', { timeout }, async (t) => {
  const prompts = [movie, movie, episode, episode];
  const client = await connect(t, 'remove-watch-success', {
    options: { capabilities },
    onElicit({ params }) {
      assertForm(params, prompts.shift());
      return prompts.length === 3 ? { action: 'decline' } : acceptance;
    },
  });
  assert.equal(read(await call(client, movie), true).code, 'INVALID_CONFIRMATION');
  for (const target of [movie, episode, episode]) {
    assert.deepEqual(read(await call(client, target)), { data: { ...target, removed: true } });
  }
  assert.deepEqual(prompts, []);
  await checkpoint(client);
});

test('remove_watch binds modern stdio approvals to the complete target and consumes them once', { timeout }, async (t) => {
  const client = await connect(t, 'remove-watch-continuations', {
    options: {
      versionNegotiation: { mode: { pin: '2026-07-28' } },
      capabilities,
      inputRequired: { autoFulfill: false },
    },
  });
  async function preview(target) {
    const result = await call(client, target, undefined, { allowInputRequired: true });
    assert.equal(result.resultType, 'input_required');
    assert.match(result.requestState, /^[a-f0-9-]{36}$/);
    assert.deepEqual(Object.keys(result.inputRequests), [key]);
    assert.equal(result.inputRequests[key].method, 'elicitation/create');
    assertForm(result.inputRequests[key].params, target);
    return result.requestState;
  }
  function resume(target, requestState, response = acceptance) {
    return call(client, target, { requestState, inputResponses: { [key]: response } });
  }
  async function assertInvalid(response) {
    assert.equal(read(await response, true).code, 'INVALID_CONFIRMATION');
  }

  await assertInvalid(resume(movie, undefined));
  await assertInvalid(resume(movie, '00000000-0000-4000-8000-000000000000'));
  const expired = await preview(movie);
  await checkpoint(client); // The fixture advances its clock by ten minutes.
  await assertInvalid(resume(movie, expired));
  await preview({ ...episode, season: 10000, number: 100000 });
  for (const response of [
    { action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: {} },
    { action: 'accept', content: { confirm: false } }, { action: 'accept', content: { confirm: 'true' } },
    { action: 'accept', content: { confirm: true, extra: true } },
  ]) {
    const state = await preview(movie);
    await assertInvalid(resume(movie, state, response));
    await assertInvalid(resume(movie, state));
  }

  const movieState = await preview(movie);
  await assertInvalid(resume({ ...movie, play_id: 'play_other' }, movieState));
  await assertInvalid(resume(episode, movieState));

  const episodeState = await preview(episode);
  for (const target of [{ ...episode, show_id: 's_other' }, { ...episode, season: 1 }, { ...episode, number: 3 }]) {
    await assertInvalid(resume(target, episodeState));
  }
  await assertInvalid(resume(movie, episodeState));
  const reordered = { number: episode.number, season: episode.season, show_id: episode.show_id, type: episode.type };
  const results = await Promise.all([resume(reordered, episodeState), resume(episode, episodeState)]);
  const successes = results.filter(({ isError }) => !isError);
  const failures = results.filter(({ isError }) => isError);
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);
  assert.deepEqual(read(successes[0]), { data: { ...episode, removed: true } });
  await assertInvalid(failures[0]);
  await assertInvalid(resume(episode, episodeState));
  await checkpoint(client);
});

test('remove_watch preserves safe conflict details and request id, filters secrets and rejects 200', { timeout }, async (t) => {
  const client = await connect(t, 'remove-watch-errors', {
    options: { capabilities },
    onElicit: () => acceptance,
  });
  for (const [play_id, expected] of [
    ['play_first', { code: 'CONFLICT', detail: 'remove_rewatches_first', request_id: 'watch/request' }],
    ['play_import', { code: 'CONFLICT', detail: 'unlisted_rewatches', request_id: 'watch/request' }],
    ['play_secret', { code: 'CONFLICT', request_id: 'watch/request' }],
    ['play_scope', { code: 'INSUFFICIENT_SCOPE', request_id: 'watch/request' }],
    ['play_wrong', { code: 'INVALID_RESPONSE' }],
  ]) {
    assert.deepEqual(read(await call(client, { type: 'movie_play', play_id }), true), failed(expected));
  }
  await checkpoint(client);
});
