import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createServerFactory } from '../src/server.js';

const token = 'synthetic-games-api-secret';
const env = { MCP_EXPERIMENTAL_GAMES: 'true', MCP_AUDIT_LOG: 'false' };
const names = ['get_game_library', 'get_game_library_entry', 'search_games'];
const id = '5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35';
const game = {
  type: 'game', ids: { refract: id, rmdb: '9ff8970c-3d02-4c45-bd24-43891467470b' },
  title: 'The Witcher 3', original_title: 'Wiedźmin 3', year: 2015, status: 'planned',
  owned: true, replay_count: 0, added_at: '2026-11-02T18:04:11.000Z',
  updated_at: '2026-11-02T18:04:11.000Z', last_played_at: null, play: null, replay: null,
};
const page = (data, cursor = null) => Response.json({ data, next_cursor: cursor, has_more: cursor !== null });

async function connect(t, config, respond) {
  const calls = [];
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const factory = createServerFactory(token, config, { fetchImpl: async (target, options) => {
    const url = new URL(target);
    calls.push(url.href);
    assert.equal(url.origin, 'https://getrefract.app');
    assert.equal(options.method, 'GET');
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + token);
    return respond(url);
  } });
  await factory({ era: 'legacy' }).connect(serverSide);
  const client = new Client({ name: 'games-tests', version: '1' });
  t.after(() => client.close());
  await client.connect(clientSide);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  return { client, calls, call };
}

test('experimental games are hidden by default and direct calls make no request', async t => {
  const { client, calls, call } = await connect(t, { MCP_TOOL_PROFILE: 'full', MCP_AUDIT_LOG: 'false' }, () => page([]));
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 26);
  for (const name of names) {
    assert.ok(!tools.some(tool => tool.name === name));
    const args = name === 'search_games' ? { query: 'Witcher' } : name === 'get_game_library_entry' ? { id } : {};
    assert.equal(await call(name, args).then(result => result.isError, () => true), true);
  }
  assert.deepEqual(calls, []);
});

test('opt-in exposes three labeled read tools and keeps library filters on empty pages', async t => {
  const { client, call } = await connect(t, env, url => {
    assert.equal(url.pathname, '/v1/games/library');
    assert.equal(url.searchParams.get('status'), 'planned');
    assert.equal(url.searchParams.get('limit'), '25');
    return url.searchParams.has('cursor') ? page([game]) : page([], 'another_page');
  });
  const tools = (await client.listTools()).tools;
  for (const name of names) {
    const tool = tools.find(item => item.name === name);
    assert.match(tool.title, /^Experimental/);
    assert.match(tool.description, /^Experimental/);
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.ok(tool.outputSchema);
  }
  const filters = { status: 'planned', limit: 25 };
  const first = await call('get_game_library', filters);
  assert.deepEqual(first.structuredContent, { data: [], next_cursor: 'another_page', has_more: true });
  const second = await call('get_game_library', { ...filters, cursor: first.structuredContent.next_cursor });
  assert.deepEqual(second.structuredContent, { data: [game], next_cursor: null, has_more: false });
});

test('details use the Refract identity and project nested play data', async t => {
  const { call } = await connect(t, env, url => {
    const requestedId = url.pathname.split('/').at(-1);
    if (requestedId === 'missing') return Response.json({ code: 'NOT_FOUND', request_id: 'req_missing' }, { status: 404 });
    assert.ok(url.pathname.startsWith('/v1/games/library/'));
    return Response.json({ ...game, rating: null, unknown: 'discard', play: {
      run_number: 1, state: 'active', playtime_minutes: 42, progress_percent: 8, target: 'normally',
      ownership: 'owned', edition_id: null, platforms: [{ key: null, name: null, abbreviation: null, family: null,
        ids: ['platform-id'], internal: true }],
      started_on: { local: '2026-11-02', tz: null }, finished_on: null, updated_at: '2026-11-02T18:04:11.000Z',
    } });
  });
  const result = await call('get_game_library_entry', { id });
  assert.equal(result.structuredContent.data.rating, null);
  assert.equal(result.structuredContent.data.play.playtime_minutes, 42);
  assert.deepEqual(result.structuredContent.data.play.platforms[0].ids, ['platform-id']);
  assert.doesNotMatch(JSON.stringify(result), /discard|internal/);
  const missing = await call('get_game_library_entry', { id: 'missing' });
  assert.equal(missing.structuredContent.code, 'NOT_FOUND');
  assert.equal(missing.structuredContent.request_id, 'req_missing');
  const mismatched = await call('get_game_library_entry', { id: 'different' });
  assert.equal(mismatched.structuredContent.code, 'INVALID_RESPONSE');
});

test('title search follows pages, preserves read-only behavior, and rejects invalid input', async t => {
  const { calls, call } = await connect(t, env, url => {
    assert.equal(url.pathname, '/v1/games/library');
    assert.equal(url.searchParams.get('limit'), '200');
    return url.searchParams.has('cursor') ? page([game]) : page([], 'another_page');
  });
  const result = await call('search_games', { query: ' WIEDZMIN ' });
  assert.deepEqual(result.structuredContent, { data: [{
    type: game.type, ids: game.ids, title: game.title, original_title: game.original_title, year: game.year, status: game.status,
  }] });
  assert.deepEqual((await call('search_games', { query: 'absent' })).structuredContent.data, []);
  const before = calls.length;
  for (const [name, args] of [
    ['search_games', { id_type: 'steam', id: '292030' }],
    ['search_games', { query: '  ' }],
    ['get_game_library', { status: 'up_to_date' }],
    ['get_game_library', { limit: 201 }],
    ['get_game_library_entry', { id: '../external' }],
  ]) {
    assert.equal(await call(name, args).then(result => result.isError, () => true), true);
  }
  assert.equal(calls.length, before);
});

test('title search bounds matches and stops on a repeated upstream cursor', async t => {
  const { call } = await connect(t, env, url => url.searchParams.has('cursor')
    ? page([game], 'last_page') : page(Array(200).fill(game), 'next_page'));
  const search = await call('search_games', { query: 'Witcher' });
  assert.equal(search.structuredContent.data.length, 200);
  assert.equal(search.structuredContent.truncated, true);

  const repeated = await connect(t, env, () => page([], 'same_page'));
  const result = await repeated.call('search_games', { query: 'Witcher' });
  assert.equal(result.structuredContent.code, 'INVALID_RESPONSE');
  assert.equal(repeated.calls.length, 2);
});

test('preview reads use existing retry, error, and secret handling', async t => {
  let requests = 0;
  const { call } = await connect(t, env, () => {
    requests += 1;
    if (requests === 1) return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'Retry-After': '0' } });
    if (requests === 2) return Response.json({ code: 'INSUFFICIENT_SCOPE', request_id: 'req_scope', detail: token }, { status: 403 });
    return page([{ ...game, title: token }]);
  });
  const denied = await call('get_game_library');
  assert.equal(requests, 2);
  assert.equal(denied.structuredContent.code, 'INSUFFICIENT_SCOPE');
  assert.equal(denied.structuredContent.request_id, 'req_scope');
  assert.doesNotMatch(JSON.stringify(denied), /synthetic-games-api-secret/);
  const reflected = await call('get_game_library');
  assert.equal(reflected.structuredContent.code, 'INVALID_RESPONSE');
  assert.doesNotMatch(JSON.stringify(reflected), /synthetic-games-api-secret/);
});
