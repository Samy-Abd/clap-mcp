import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, token } from './fixtures/stdio-client.js';
import { failed } from './fixtures/error-body.js';

const movie = { target: 'movie', id: 'retry' };
const show = { target: 'show', id: 'absent' };
const episode = { target: 'episode', id: 'show', season: 0, number: 2 };
const capabilities = { elicitation: { form: {} } };
const key = 'confirm_rating_removal';
const acceptance = { action: 'accept', content: { confirm: true } };
const timeout = 10000;

function call(client, args, continuation, options) {
  return client.callTool({ name: 'remove_rating', arguments: args, ...continuation }, options);
}

function read(result, error = false) {
  assert.equal(Boolean(result.isError), error, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

function assertForm(params, { target, id, season, number }) {
  assert.equal(params.mode, 'form');
  if (target === 'episode') {
    assert.ok(params.message.includes(`l’épisode ${number} de la saison ${season} (numérotation TMDB) de cette série`));
  } else {
    assert.ok(params.message.includes(`La note ${target === 'movie' ? 'de ce film' : 'de cette série'}`));
    assert.match(params.message, /La critique éventuelle est conservée/);
  }
  assert.ok(params.message.includes(`ID ${id}. `), params.message);
  assert.match(params.message, id === 'absent' ? /^Titre non vérifié \(œuvre absente/ : /^Titre Refract : "Le Film"/);
  assert.match(params.message, /sera supprimée.*Confirmez-vous/);
  assert.ok(!params.requestedSchema.required?.includes("confirm"));
  assert.equal(params.requestedSchema.properties.confirm.type, 'boolean');
  assert.equal(params.requestedSchema.properties.confirm.default, undefined);
  assert.ok(!JSON.stringify(params).includes(token));
}

async function checkpoint(client) {
  read(await client.callTool({ name: 'get_stats', arguments: {} }));
}

test('remove_rating validates the exact target and requires an elicitation-capable stdio client', { timeout }, async (t) => {
  const client = await connect(t, 'remove-rating-validation');
  const tool = (await client.listTools()).tools.find(({ name }) => name === 'remove_rating');
  assert.match(tool.description, /ratings:write.*formulaire MCP/);
  assert.equal(tool.annotations.destructiveHint, true);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ['id', 'number', 'season', 'target']);

  for (const args of [
    {}, { ...movie, target: 'game' }, { ...movie, id: 'a/b' }, { ...movie, id: 'a'.repeat(65) },
    { ...movie, season: 0 }, { ...show, number: 1 }, { ...episode, season: undefined }, { ...episode, number: undefined },
    { ...episode, season: -1 }, { ...episode, season: 10001 }, { ...episode, number: 0 }, { ...episode, number: 100001 },
    { ...episode, number: 2.5 }, { ...movie, confirm: true }, { ...movie, confirmation_id: 'old' },
  ]) {
    const result = await call(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }

  const result = await call(client, movie);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /did not declare the required capability/);
  await checkpoint(client);
});

test('remove_rating deletes each approved target over stdio and preserves Refract errors', { timeout }, async (t) => {
  const denied = { target: 'movie', id: 'scope' };
  const wrongStatus = { target: 'movie', id: 'wrong' };
  const prompts = [movie, movie, show, episode, denied, wrongStatus];
  const client = await connect(t, 'remove-rating-success', {
    options: { capabilities },
    onElicit({ params }) {
      assertForm(params, prompts.shift());
      return prompts.length === 5 ? { action: 'decline' } : acceptance;
    },
  });

  assert.equal(read(await call(client, movie), true).code, 'INVALID_CONFIRMATION');
  await checkpoint(client);
  for (const args of [movie, show, episode]) {
    assert.deepEqual(read(await call(client, args)), { data: { ...args, removed: true } });
  }
  assert.deepEqual(read(await call(client, denied), true), failed({ code: 'INSUFFICIENT_SCOPE', request_id: 'rating/request' }));
  assert.deepEqual(read(await call(client, wrongStatus), true), failed({ code: 'INVALID_RESPONSE' }));
  assert.deepEqual(prompts, []);
  await checkpoint(client);
});

test('remove_rating binds modern stdio approvals to every target field and rejects replay', { timeout }, async (t) => {
  const client = await connect(t, 'remove-rating-continuations', {
    options: {
      versionNegotiation: { mode: { pin: '2026-07-28' } },
      capabilities,
      inputRequired: { autoFulfill: false },
    },
  });
  async function preview(args) {
    const result = await call(client, args, undefined, { allowInputRequired: true });
    assert.equal(result.resultType, 'input_required');
    assert.match(result.requestState, /^[a-f0-9-]{36}$/);
    assert.deepEqual(Object.keys(result.inputRequests), [key]);
    assert.equal(result.inputRequests[key].method, 'elicitation/create');
    assertForm(result.inputRequests[key].params, args);
    return result.requestState;
  }
  function resume(args, requestState, response = acceptance) {
    return call(client, args, { requestState, inputResponses: { [key]: response } });
  }
  async function assertInvalid(result) {
    assert.equal(read(await result, true).code, 'INVALID_CONFIRMATION');
  }

  await assertInvalid(resume(movie, undefined));
  await preview({ ...episode, season: 10000, number: 100000 });
  for (const response of [
    { action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: {} },
    { action: 'accept', content: { confirm: false } }, { action: 'accept', content: { confirm: true, extra: true } },
  ]) {
    const state = await preview(episode);
    await assertInvalid(resume(episode, state, response));
    await assertInvalid(resume(episode, state));
  }
  const state = await preview(episode);
  for (const other of [
    { target: 'show', id: episode.id }, { ...episode, id: 'other' },
    { ...episode, season: 1 }, { ...episode, number: 3 },
  ]) {
    await assertInvalid(resume(other, state));
  }
  await checkpoint(client);

  const reordered = { number: episode.number, season: episode.season, id: episode.id, target: episode.target };
  const results = await Promise.all([resume(reordered, state), resume(episode, state)]);
  assert.deepEqual(read(results.find(({ isError }) => !isError)), { data: { ...episode, removed: true } });
  await assertInvalid(results.find(({ isError }) => isError));
  await assertInvalid(resume(episode, state));
  await checkpoint(client);
});
