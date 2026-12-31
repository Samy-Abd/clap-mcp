import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServerFactory } from '../src/server.js';
import { connectWorker } from './fixtures/worker-client.js';

const token = 'media-preview-refract-test-secret';
const flags = { MCP_EXPERIMENTAL_MEDIA: 'true', MCP_EXPERIMENTAL_MEDIA_WRITES: 'true' };
const instant = '2024-03-17T20:00:00Z';
const key = 'c1f0a1de-3b0e-4d0c-9a53-5f0f3c1d7e21';
const movie = { type: 'movie', ids: { refract: 'm_example' }, title: 'The Movie' };
const show = { type: 'show', ids: { refract: 's_example' }, title: 'The Show' };
const favorite = { ...movie, favorited_at: instant };
const episode = { season: 2, number: 4 };
const rewatch = { id: 'episode_rewatch', show, scope: 'episode', season: 2, episode, watched_at: { local: '2024-03-17', tz: null } };
const whole = { ...rewatch, id: 'whole_rewatch', scope: 'show', season: null, episode: null };
const position = {
  type: 'episode', movie: null, show, episode, progress_percent: 5, position_seconds: 100, duration_seconds: 2000,
  state: 'paused', source: 'plex', updated_at: instant,
};
const moviePosition = { ...position, type: 'movie', movie, show: null, episode: null };
const episodeTarget = { type: 'episode', id: show.ids.refract, ...episode };
const movieTarget = { type: 'movie', id: movie.ids.refract };
const episodePosition = { ...episodeTarget, position_seconds: 270.5, duration_seconds: 2000, state: 'paused' };
const logArgs = { show_id: show.ids.refract, ...episode, watched_at: instant, idempotency_key: key };
const lookupArgs = { id_type: 'tvdb', id: '371572', season: 1, number: 3, numbering: 'tvdb' };

const page = (data, cursor = null) => Response.json({ data, next_cursor: cursor, has_more: cursor !== null });
const stateTools = ['add_favorite', 'remove_favorite', 'set_resume_position', 'clear_resume_position', 'log_episode_rewatch', 'remove_episode_rewatch', 'resolve_episode'];
const writes = calls => calls.filter(({ method, path }) => method !== 'GET' || path.startsWith('/v1/search/'));

async function connect(t, config = {}, override = () => undefined) {
  const calls = [];
  const env = { MCP_AUDIT_LOG: 'false', MCP_TOOL_PROFILE: 'full', ...config };
  const factory = createServerFactory(token, env, { fetchImpl: async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, 'https://getrefract.app');
    const headers = new Headers(options.headers);
    assert.equal(headers.get('authorization'), 'Bearer ' + token);
    const call = { path: url.pathname, method: options.method, query: Object.fromEntries(url.searchParams), headers,
      body: options.body === undefined ? undefined : JSON.parse(options.body) };
    calls.push(call);
    const alternative = override(call);
    if (alternative !== undefined) return alternative;
    const { method, path, body } = call;
    if (method === 'GET') {
      switch (path) {
        case '/v1/favorites': return page([favorite]);
        case '/v1/progress': return page([position, moviePosition]);
        case '/v1/history/rewatches': return page([rewatch, whole]);
        case '/v1/library/s_example': return Response.json({ ...show, status: 'in_progress' });
        case '/v1/search/tvdb/371572': return Response.json({ data: [{ type: 'episode', show, episode }] });
      }
    }
    if (method === 'DELETE') return new Response(null, { status: 204 });
    switch (path) {
      case '/v1/favorites/m_example': return Response.json(favorite, { status: 201 });
      case '/v1/progress/movies/m_example': return new Response(null, { status: 204 });
      case '/v1/progress/episodes/s_example/2/4': return Response.json({ ...position, position_seconds: Math.round(body.position_seconds), source: 'api' });
      case '/v1/history/rewatches': return Response.json({ result: 'rewatched', rewatch, revisit_ticked: true }, { status: 201 });
      default: throw new Error('Unexpected mocked route: ' + method + ' ' + path);
    }
  } });
  const handler = createMcpHandler(factory);
  const principal = { binding: 'media-client', label: 'media-client', profile: env.MCP_TOOL_PROFILE };
  const client = await connectWorker(t, (url, init) => handler.fetch(new Request(url, init), {
    authInfo: { token: '', clientId: principal.label, scopes: [], extra: { principal } },
  }));
  const call = (name, args = {}, retry, options) => client.callTool({ name, arguments: args, ...retry }, options);
  return { client, calls, call };
}

async function preview(call, name, args) {
  const result = await call(name, args, undefined, { allowInputRequired: true });
  assert.equal(result.resultType, 'input_required', JSON.stringify(result));
  assert.equal(result.inputRequests['confirm_' + name].method, 'elicitation/create');
  assert.doesNotMatch(JSON.stringify(result), /media-preview-refract-test-secret/);
  return result;
}

function approve(call, name, args, state, response = { action: 'accept', content: { confirm: true } }) {
  return call(name, args, { requestState: state, inputResponses: { ['confirm_' + name]: response } });
}

test('media preview access requires both opt-ins and uses the authenticated client profile', async t => {
  for (const config of [{}, { MCP_EXPERIMENTAL_MEDIA_WRITES: 'true' }, { MCP_EXPERIMENTAL_MEDIA: 'true' },
    { ...flags, MCP_TOOL_PROFILE: 'read-only' }]) {
    const { client, call, calls } = await connect(t, config);
    const { tools } = await client.listTools();
    assert.ok(!tools.some(tool => stateTools.includes(tool.name)));
    assert.equal(tools.some(tool => tool.name === 'get_favorites'), config.MCP_EXPERIMENTAL_MEDIA === 'true');
    assert.equal(await call('add_favorite', { id: movie.ids.refract }).then(result => result.isError, () => true), true);
    assert.deepEqual(calls, []);
  }
  const enabled = await connect(t, { ...flags, MCP_TOOL_PROFILE: 'read-write' });
  assert.ok(!(await enabled.client.listTools()).tools.some(tool => tool.name === 'clear_resume_position'));
  const protectedClear = await enabled.call('set_resume_position', { ...movieTarget, position_seconds: 1800, duration_seconds: 2000, state: 'stopped' });
  assert.equal(protectedClear.structuredContent.code, 'MCP_ACCESS_DENIED');
  assert.deepEqual(enabled.calls, []);
});

test('preview reads keep scoped routes, empty pages, filters, and unknown enum compatibility', async t => {
  const { client, call, calls } = await connect(t, { MCP_EXPERIMENTAL_MEDIA: 'true', MCP_TOOL_PROFILE: 'read-only' },
    req => req.path === '/v1/favorites' ? (req.query.cursor ? page([favorite]) : page([{ type: 'future' }], 'tail')) : undefined);
  const names = ['get_favorites', 'get_resume_positions', 'get_rewatches'];
  for (const name of names) {
    const tool = (await client.listTools()).tools.find(item => item.name === name);
    assert.match(tool.title, /^Experimental/);
    assert.equal(tool.annotations.readOnlyHint, true);
  }
  const first = await call('get_favorites', { type: 'movie', limit: 1 });
  assert.deepEqual(first.structuredContent, { data: [], next_cursor: 'tail', has_more: true });
  const second = await call('get_favorites', { type: 'movie', limit: 1, cursor: first.structuredContent.next_cursor });
  assert.deepEqual(second.structuredContent.data, [favorite]);
  assert.deepEqual(calls[1].query, { type: 'movie', limit: '1', cursor: 'tail' });
  assert.deepEqual((await call('get_resume_positions')).structuredContent.data, [position, moviePosition]);
  assert.deepEqual((await call('get_rewatches')).structuredContent.data, [rewatch, whole]);
  assert.deepEqual(writes(calls), []);
});

test('all preview mutations and episode lookup require exact, one-time approval', async t => {
  const { call, calls } = await connect(t, flags);
  const cases = [
    ['add_favorite', { id: movie.ids.refract }, 'PUT', '/v1/favorites/m_example'],
    ['remove_favorite', { id: movie.ids.refract }, 'DELETE', '/v1/favorites/m_example'],
    ['set_resume_position', episodePosition, 'PUT', '/v1/progress/episodes/s_example/2/4'],
    ['set_resume_position', { ...movieTarget, position_seconds: 1800, duration_seconds: 2000, state: 'stopped' }, 'PUT', '/v1/progress/movies/m_example'],
    ['clear_resume_position', episodeTarget, 'DELETE', '/v1/progress/episodes/s_example/2/4'],
    ['clear_resume_position', movieTarget, 'DELETE', '/v1/progress/movies/m_example'],
    ['log_episode_rewatch', logArgs, 'POST', '/v1/history/rewatches'],
    ['remove_episode_rewatch', { id: rewatch.id }, 'DELETE', '/v1/history/rewatches/episode_rewatch'],
    ['resolve_episode', lookupArgs, 'GET', '/v1/search/tvdb/371572'],
  ];
  for (const [name, args, method, path] of cases) {
    const before = writes(calls).length;
    const form = await preview(call, name, args);
    assert.equal(writes(calls).length, before);
    const result = await approve(call, name, args, form.requestState);
    assert.ok(result.structuredContent.data, JSON.stringify(result));
    assert.equal(writes(calls).length, before + 1);
    const dispatched = writes(calls).at(-1);
    assert.deepEqual([dispatched.method, dispatched.path], [method, path]);
    if (name === 'log_episode_rewatch') {
      assert.equal(dispatched.headers.get('idempotency-key'), '"' + key + '"');
      assert.deepEqual(dispatched.body, { show_id: show.ids.refract, ...episode, watched_at: instant });
      assert.equal(result.structuredContent.data.revisit_ticked, true);
    }
    if (name === 'resolve_episode') {
      assert.deepEqual(dispatched.query, { type: 'episode', season: '1', number: '3', numbering: 'tvdb' });
      assert.deepEqual(result.structuredContent.data[0].episode, episode);
    }
    if (name === 'set_resume_position' && args.type === 'movie') {
      assert.match(form.inputRequests.confirm_set_resume_position.params.message, /clears the saved position/);
      assert.equal(result.structuredContent.data.cleared, true);
    }
    const replay = await approve(call, name, args, form.requestState);
    assert.equal(replay.structuredContent.code, 'INVALID_CONFIRMATION');
    assert.equal(writes(calls).length, before + 1);
  }
});

test('declined, altered, stale and invalid actions make no write', async t => {
  let changed = false;
  const { call, calls } = await connect(t, flags,
    req => req.method === 'GET' && req.path === '/v1/progress' && changed ? page([{ ...position, source: 'emby' }]) : undefined);
  const blocked = await call('remove_episode_rewatch', { id: whole.id });
  assert.equal(blocked.structuredContent.code, 'CONFLICT');
  assert.equal(blocked.structuredContent.detail, 'remove_in_app');

  const form = await preview(call, 'set_resume_position', episodePosition);
  assert.match(form.inputRequests.confirm_set_resume_position.params.message, /100 of 2000 seconds.*plex.*270\.5/);
  const altered = await approve(call, 'set_resume_position', { ...episodePosition, position_seconds: 271 }, form.requestState);
  assert.equal(altered.structuredContent.code, 'INVALID_CONFIRMATION');

  const declined = await preview(call, 'set_resume_position', episodePosition);
  const denied = await approve(call, 'set_resume_position', episodePosition, declined.requestState, { action: 'decline' });
  assert.equal(denied.structuredContent.code, 'INVALID_CONFIRMATION');

  changed = true;
  const stale = await approve(call, 'set_resume_position', episodePosition, form.requestState);
  assert.equal(stale.structuredContent.code, 'MCP_PRECONDITION_CHANGED');
  const before = calls.length;
  for (const [name, args] of [
    ['set_resume_position', { ...episodePosition, duration_seconds: 0 }],
    ['clear_resume_position', { ...episodeTarget, season: undefined }],
    ['log_episode_rewatch', { ...logArgs, number: 0 }],
    ['resolve_episode', { id_type: 'tmdb', id: '123', number: 10 }],
  ]) {
    assert.equal(await call(name, args).then(result => result.isError, () => true), true);
  }
  assert.equal(calls.length, before);
  assert.deepEqual(writes(calls), []);
});

test('rewatch retries preserve the key and progress errors preserve the request ID without secrets', async t => {
  let throttled = true;
  const { call, calls } = await connect(t, flags, req => {
    if (req.path === '/v1/progress' && req.method === 'GET') {
      return Response.json({ code: 'INSUFFICIENT_SCOPE', request_id: 'resume_scope', detail: token }, { status: 403 });
    }
    if (req.method === 'POST' && throttled) {
      throttled = false;
      return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'Retry-After': '0' } });
    }
  });
  const denied = await call('get_resume_positions');
  assert.deepEqual([denied.structuredContent.code, denied.structuredContent.request_id], ['INSUFFICIENT_SCOPE', 'resume_scope']);
  assert.ok(!JSON.stringify(denied).includes(token));
  const form = await preview(call, 'log_episode_rewatch', logArgs);
  const result = await approve(call, 'log_episode_rewatch', logArgs, form.requestState);
  assert.equal(result.structuredContent.data.result, 'rewatched');
  const requests = writes(calls);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].headers.get('idempotency-key'), requests[1].headers.get('idempotency-key'));
  assert.deepEqual(requests[0].body, requests[1].body);
});
