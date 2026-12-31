import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServerFactory } from '../src/server.js';
import { connectWorker } from './fixtures/worker-client.js';

const token = 'games-integration-test-refract-token';
const id = '5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35';
const date = '2024-03-17';
const instant = date + 'T20:00:00Z';
const catalogue = { type: 'game', ids: { refract: id, rmdb: null }, title: 'Preview game', original_title: null, year: null };
const play = { run_number: 1, state: 'active', playtime_minutes: 42, progress_percent: 8, target: 'normally',
  ownership: null, edition_id: null, platforms: [], started_on: null, finished_on: null, updated_at: instant };
const session = { id: 'session-id', game: catalogue, played_at: { local: date, tz: null }, minutes: 12, source: 'logged', platform: null, store: null };
const rating = { game: catalogue, value: 7, completed_on: null, rated_at: instant, updated_at: instant };
const listGame = { ...catalogue, position: 0, note: null, added_at: instant };
const list = { id: 'list_a', name: 'Backlog', description: null, visibility: 'private', is_smart: false,
  item_count: 1, url: 'https://getrefract.app/list/list_a', created_at: instant, updated_at: instant };
const library = { ...catalogue, status: 'planned', play, replay: null, added_at: instant, updated_at: instant };
const flags = { MCP_EXPERIMENTAL_GAMES: 'true', MCP_EXPERIMENTAL_GAME_WRITES: 'true' };
const page = data => Response.json({ data, next_cursor: null, has_more: false });
const ratingPath = '/v1/ratings/games';
const listPath = '/v1/lists/list_a/games';
const detailPath = '/v1/games/library/' + id;
const sessionsPath = '/v1/games/sessions';
const statusArgs = { id, status: 'completed' };
const key = 'c1f0a1de-3b0e-4d0c-9a53-5f0f3c1d7e21';

async function connect(t, config = {}, override = () => undefined) {
  const calls = [];
  const factory = createServerFactory(token, { MCP_TOOL_PROFILE: 'full', MCP_AUDIT_LOG: 'false', ...config }, {
    fetchImpl: async (target, options) => {
      const url = new URL(target);
      assert.equal(url.origin, 'https://getrefract.app');
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + token);
      const entry = { method: options.method, path: url.pathname, params: Object.fromEntries(url.searchParams), headers: new Headers(options.headers),
        body: options.body ? JSON.parse(options.body) : undefined };
      calls.push(entry);
      const custom = override(entry);
      if (custom !== undefined) return custom;
      if (entry.method === 'GET') {
        switch (entry.path) {
          case detailPath: return Response.json(library);
          case '/v1/games/library': return page([library]);
          case '/v1/games/playthroughs': return page([{ ...play, game: catalogue }]);
          case sessionsPath: return page([session]);
          case ratingPath: return page([rating]);
          case listPath: return page([listGame]);
          case '/v1/lists': return page([list]);
          case '/v1/stats': return Response.json({ watch_time: { total_minutes: 100 }, games: { play_minutes: 42, played: 1, finished: 0 } });
          case '/v1/calendar': return Response.json({ start: date, end: date, timezone: 'UTC', data: [], games: [{ game: catalogue, release_date: date }] });
          case '/v1/changes/head': return Response.json({ cursor: 'head' });
          case '/v1/changes': return Response.json({ data: [
            { type: 'movie_play', action: 'delete' },
            { type: 'game_session', action: 'upsert', changed_at: instant, session_id: session.id, game: catalogue.ids, item: session },
            { type: 'game_playthrough', action: 'upsert', changed_at: instant, game: catalogue.ids, run_number: 1, item: { ...play, game: catalogue } },
            { type: 'game_library_item', action: 'delete', changed_at: instant, ids: catalogue.ids, item: null },
            { type: 'game_rating', action: 'delete', changed_at: instant, ids: catalogue.ids, item: null },
          ], next_cursor: 'tail', has_more: false });
          case '/v1/search/steam/292030': return Response.json({ data: [catalogue] });
        }
      }
      if (entry.method === 'DELETE') return new Response(null, { status: 204 });
      switch (entry.path) {
        case detailPath: return Response.json({ ...library, status: entry.body.status }, { status: 200 });
        case detailPath + '/play': return Response.json({ play: { ...play, game: catalogue, playtime_minutes: entry.body.playtime_minutes }, replay_finished: false });
        case sessionsPath: return Response.json({ result: 'merged', session, play: { ...play, game: catalogue } });
        case ratingPath + '/' + id: return Response.json({ ...rating, value: entry.body.value });
        case listPath + '/' + id: return Response.json(listGame, { status: 201 });
        default: throw new Error('Unexpected mocked route: ' + entry.path);
      }
    },
  });
  const handler = createMcpHandler(factory);
  const principal = { binding: 'games-client', label: 'games-client', profile: config.MCP_TOOL_PROFILE ?? 'full', exportDatasets: config.MCP_EXPORT_DATASETS };
  const client = await connectWorker(t, (url, init) => handler.fetch(new Request(url, init), {
    authInfo: { token: '', clientId: principal.label, scopes: [], extra: { principal } },
  }));
  const call = (name, args = {}, retry, options) => client.callTool({ name, arguments: args, ...retry }, options);
  return { client, calls, call };
}

async function preview(call, name, args) {
  const response = await call(name, args, undefined, { allowInputRequired: true });
  assert.equal(response.resultType, 'input_required', JSON.stringify(response));
  assert.equal(response.inputRequests['confirm_' + name].method, 'elicitation/create');
  assert.doesNotMatch(JSON.stringify(response), /games-integration-test-refract-token/);
  return response;
}
function resume(call, name, args, requestState, content = { confirm: true }) {
  return call(name, args, { requestState, inputResponses: { ['confirm_' + name]: { action: 'accept', content } } });
}
const writeCalls = calls => calls.filter(({ method, path }) => method !== 'GET' || path.startsWith('/v1/search/'));

test('game writes cannot be discovered or called through a read-only or partially enabled configuration', async t => {
  for (const config of [{ MCP_EXPERIMENTAL_GAMES: 'true' }, { MCP_EXPERIMENTAL_GAME_WRITES: 'true' },
    { ...flags, MCP_TOOL_PROFILE: 'read-only' }]) {
    const { client, calls, call } = await connect(t, config);
    const { tools } = await client.listTools();
    assert.ok(!tools.some(tool => ['set_game_status', 'resolve_game', 'log_game_session'].includes(tool.name)));
    assert.equal(await call('set_game_status', statusArgs).then(result => result.isError, () => true), true);
    assert.deepEqual(calls, []);
  }
  const { call, calls, client } = await connect(t, { ...flags, MCP_TOOL_PROFILE: 'read-write' });
  assert.ok(!(await client.listTools()).tools.some(tool => tool.name === 'remove_game_from_library'));
  const denied = await call('modify_list_games', { list_id: 'list_a', id, action: 'remove' });
  assert.equal(denied.structuredContent.code, 'MCP_ACCESS_DENIED');
  assert.deepEqual(calls, []);
});

test('read-only clients can browse and sync the experimental game collections', async t => {
  const { call, calls } = await connect(t, { MCP_EXPERIMENTAL_GAMES: 'true', MCP_TOOL_PROFILE: 'read-only' });
  for (const [tool, args] of [['get_game_playthroughs', { limit: 1 }], ['get_game_sessions', {}], ['get_game_ratings', {}],
    ['get_list_games', { list_id: 'list_a' }], ['get_game_calendar', { start: date, days: 1 }]]) {
    const response = await call(tool, args);
    assert.equal(response.structuredContent.data.length, 1, JSON.stringify(response));
  }
  const stats = await call('get_game_stats');
  assert.deepEqual(stats.structuredContent, { data: { play_minutes: 42, played: 1, finished: 0 } });
  assert.deepEqual((await call('get_game_changes')).structuredContent, { cursor: 'head' });
  const changes = (await call('get_game_changes', { cursor: 'head' })).structuredContent;
  assert.equal(changes.next_cursor, 'tail');
  assert.deepEqual(changes.data.map(event => event.type), ['game_session', 'game_playthrough', 'game_library_item', 'game_rating']);
  assert.deepEqual(calls.at(-1).params, { cursor: 'head', limit: '100', include: 'games' });
  assert.deepEqual(writeCalls(calls), []);
});

test('game sync advances empty pages and exposes reset errors', async t => {
  const { call } = await connect(t, flags, entry => {
    if (entry.path !== '/v1/changes') return;
    if (entry.params.cursor === 'expired') return Response.json({ code: 'SYNC_RESET_REQUIRED', request_id: 'sync-request' }, { status: 410 });
    return Response.json({ data: [{ type: 'movie_play' }], next_cursor: 'next', has_more: true });
  });
  assert.deepEqual((await call('get_game_changes', { cursor: 'empty' })).structuredContent,
    { data: [], next_cursor: 'next', has_more: true });
  const reset = (await call('get_game_changes', { cursor: 'expired' })).structuredContent;
  assert.equal(reset.code, 'SYNC_RESET_REQUIRED');
  assert.equal(reset.request_id, 'sync-request');
  assert.equal(reset.full_sync_required, true);
});

test('each write route requires its own single-use approval and uses the documented method', async t => {
  const { call, calls } = await connect(t, flags);
  const responses = [
    ['resolve_game', { id_type: 'steam', id: '292030' }, 'GET', '/v1/search/steam/292030'],
    ['set_game_status', statusArgs, 'PUT', detailPath],
    ['set_game_play', { id, playtime_minutes: 54 }, 'PUT', detailPath + '/play'],
    ['log_game_session', { game_id: id, played_on: date, minutes: 12, idempotency_key: key }, 'POST', sessionsPath],
    ['set_game_rating', { id, value: 8, visibility: 'private' }, 'PUT', ratingPath + '/' + id],
    ['remove_game_rating', { id }, 'DELETE', ratingPath + '/' + id],
    ['modify_list_games', { list_id: 'list_a', id, action: 'add' }, 'PUT', listPath + '/' + id],
    ['modify_list_games', { list_id: 'list_a', id, action: 'remove' }, 'DELETE', listPath + '/' + id],
    ['remove_game_from_library', { id }, 'DELETE', detailPath],
  ];
  for (const [name, args, method, path] of responses) {
    const before = writeCalls(calls).length;
    const request = await preview(call, name, args);
    assert.equal(writeCalls(calls).length, before);
    if (name === 'remove_game_from_library') assert.match(request.inputRequests['confirm_' + name].params.message, /playthroughs, sessions, rating and review/);
    const result = await resume(call, name, args, request.requestState);
    assert.ok(result.structuredContent.data, JSON.stringify(result));
    assert.equal(writeCalls(calls).length, before + 1);
    const transaction = writeCalls(calls).at(-1);
    assert.deepEqual([transaction.method, transaction.path], [method, path]);
    if (name === 'log_game_session') {
      assert.equal(transaction.headers.get('idempotency-key'), '"' + key + '"');
      assert.deepEqual(transaction.body, { game_id: id, played_on: date, minutes: 12 });
      assert.equal(result.structuredContent.data.result, 'merged');
    }
    const replay = await resume(call, name, args, request.requestState);
    assert.equal(replay.structuredContent.code, 'INVALID_CONFIRMATION');
    assert.equal(writeCalls(calls).length, before + 1);
  }
});

test('altered arguments, declined confirmation, and stale state dispatch no write', async t => {
  let changed = false;
  const { call, calls } = await connect(t, flags, entry =>
    entry.method === 'GET' && entry.path === detailPath && changed ? Response.json({ ...library, status: 'dropped' }) : undefined);
  const request = await preview(call, 'set_game_status', statusArgs);
  assert.match(request.inputRequests.confirm_set_game_status.params.message, /Preview game.*planned.*completed/);
  assert.equal((await resume(call, 'set_game_status', { ...statusArgs, status: 'on_hold' }, request.requestState)).structuredContent.code, 'INVALID_CONFIRMATION');
  const denied = await preview(call, 'set_game_status', statusArgs);
  assert.equal((await resume(call, 'set_game_status', statusArgs, denied.requestState, { confirm: false })).structuredContent.code, 'INVALID_CONFIRMATION');
  changed = true;
  const stale = await resume(call, 'set_game_status', statusArgs, request.requestState);
  assert.equal(stale.structuredContent.code, 'MCP_PRECONDITION_CHANGED');
  assert.deepEqual(writeCalls(calls), []);
});

test('dated session retries keep the key and exact payload; invalid dates fail before any call', async t => {
  let rate = true;
  const { call, calls } = await connect(t, flags, entry => {
    if (entry.method !== 'POST' || !rate) return;
    rate = false;
    return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'Retry-After': '0' } });
  });
  const args = { game_id: id, played_at: instant, minutes: 12, idempotency_key: key };
  assert.equal(await call('log_game_session', { ...args, played_on: date }).then(result => result.isError, () => true), true);
  assert.deepEqual(calls, []);
  const request = await preview(call, 'log_game_session', args);
  const committed = await resume(call, 'log_game_session', args, request.requestState);
  assert.equal(committed.structuredContent.data.result, 'merged');
  const attempts = writeCalls(calls);
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts.map(entry => entry.headers.get('idempotency-key')), ['"' + key + '"', '"' + key + '"']);
  assert.deepEqual(attempts[0].body, attempts[1].body);
});

test('game exports require an explicit dataset permission and use local CSV serialization', async t => {
  const { call, calls } = await connect(t, flags);
  const denied = await call('export_data', { dataset: 'game_library' });
  assert.equal(denied.structuredContent.code, 'MCP_ACCESS_DENIED');
  assert.deepEqual(calls, []);
  const allowed = await connect(t, { ...flags, MCP_EXPORT_DATASETS: 'game_library,list_games' });
  const csv = await allowed.call('export_data', { dataset: 'game_library', format: 'csv' });
  assert.equal(csv.structuredContent.data.count, 1);
  assert.match(csv.structuredContent.data.content, /Preview game/);
  const games = await allowed.call('export_data', { dataset: 'list_games', list_id: 'list_a', format: 'json' });
  assert.equal(games.structuredContent.data.count, 1);
  assert.equal(allowed.calls.at(-1).path, listPath);
});
