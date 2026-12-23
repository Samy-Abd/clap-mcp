import assert from 'node:assert/strict';
import { once } from 'node:events';

const page = (data = [], nextCursor = null) => Response.json({
  data, next_cursor: nextCursor, has_more: nextCursor !== null,
});
const list = (id, name, itemCount) => ({
  id, name, item_count: itemCount, description: null, visibility: 'private', is_smart: false,
  url: null, created_at: '2026-10-27T20:41:55Z', updated_at: '2026-10-27T20:41:55Z',
});
const ordinaryList = list('list_weekend', 'Week-end', 3);
const empty = ['GET /v1/lists?limit=200', () => page()];
const named = ['GET /v1/lists?limit=200', () => page([ordinaryList])];
const cursor = (number, response) => [`GET /v1/lists?limit=200&cursor=${number}`, response];
const stats = ['GET /v1/stats', () => Response.json({
  watch_time: { total_minutes: 0, shows_minutes: 0, anime_minutes: 0, movies_minutes: 0 },
  shows: { titles: 0, episodes_watched: 0 }, anime: { titles: 0, episodes_watched: 0 }, movies: { watched: 0 },
  streak: { current_days: 0, longest_days: 0, active_today: false }, computed_at: null, refreshing: false,
})];
const deleted = id => [`DELETE /v1/lists/${id}`, () => new Response(null, { status: 204 })];
let rateAt;
let lookupCancelled;

const expectedCalls = {
  'delete-list-validation': [empty, stats],
  'delete-list-success': [
    named, stats,
    ['GET /v1/lists?limit=200', () => page([list('retry', 'À voir', 0)])],
    ['DELETE /v1/lists/retry', () => {
      rateAt = Date.now();
      return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'retry-after': '1' } });
    }],
    ['DELETE /v1/lists/retry', () => {
      assert.ok(Date.now() - rateAt >= 900);
      return new Response(null, { status: 204 });
    }],
    empty, deleted('absent'),
    empty, ['DELETE /v1/lists/scope', () => Response.json({ code: 'INSUFFICIENT_SCOPE', request_id: 'list/request' }, { status: 403 })],
    empty, ['DELETE /v1/lists/wrong', () => Response.json({})],
    stats,
  ],
  'delete-list-continuations': [named, named, named, named, named, stats, deleted('list_weekend'), stats],
  'delete-list-cancellation': [
    ['GET /v1/lists?limit=200', (_token, { signal }) => {
      lookupCancelled = once(signal, 'abort');
      return lookupCancelled.then(() => { throw signal.reason; });
    }],
    stats,
    ['GET /v1/stats', async () => {
      await lookupCancelled;
      return stats[1]();
    }],
  ],
  'delete-list-legacy-http': [stats],
  'delete-list-modern-http': [named, named, stats, deleted('list_weekend'), stats],
  'delete-list-metadata': [
    ['GET /v1/lists?limit=200', () => page([list('other', 'Autre', 5)], '1')],
    cursor(1, () => page([list('list_weekend', `Week-end\nSuite\u202e${'a'.repeat(250)}`, 3)])),
    ['GET /v1/lists?limit=200', () => page([], '1')],
    ...[1, 2, 3, 4].map(number => cursor(number, () => page([], String(number + 1)))),
    ['GET /v1/lists?limit=200', () => page([list('duplicate', 'Premier', 5), list('duplicate', 'Deuxième', 1)])],
    ['GET /v1/lists?limit=200', () => page([{ id: 'malformed', name: 'Champs manquants' }])],
    ['GET /v1/lists?limit=200', () => page([], 'same')],
    cursor('same', () => page([list('cycle', 'Non vérifié', 1)], 'same')),
    ['GET /v1/lists?limit=200', () => Response.json({ code: 'INSUFFICIENT_SCOPE' }, { status: 403 })],
    ['GET /v1/lists?limit=200', token => page([list('secret', token, 1)])],
    stats,
  ],
};

let callIndex = 0;

export async function deleteListFetch(input, options, scenario, token) {
  const url = new URL(input);
  assert.equal(url.origin, 'https://getrefract.app');
  assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${token}`);
  assert.equal(options.body, undefined);
  if (url.pathname !== '/v1/stats') assert.ok(options.signal instanceof AbortSignal);
  const [expected, response] = expectedCalls[scenario][callIndex++] ?? [];
  assert.equal(`${options.method} ${url.pathname}${url.search}`, expected);
  return response(token, options);
}
