import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const scenario = process.env.REFRACT_BUDGET_SCENARIO;
let calls = 0;
let cancelled = 0;
const page = (data, cursor = null) => Response.json({ data, next_cursor: cursor, has_more: cursor !== null });
const work = { type: 'movie', is_anime: false, ids: { refract: 'm_budget' }, title: 'Film', status: 'planned' };

globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  assert.equal(url.origin, 'https://getrefract.app');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${process.env.REFRACT_TOKEN}`);
  if (url.pathname === '/v1/stats') return Response.json({
    watch_time: { total_minutes: 0, shows_minutes: 0, anime_minutes: 0, movies_minutes: 0 },
    shows: { titles: 0, episodes_watched: cancelled }, anime: { titles: 0, episodes_watched: 0 },
    movies: { watched: calls }, streak: { current_days: 0, longest_days: 0, active_today: false },
    computed_at: null, refreshing: false,
  });
  calls++;
  options.signal.addEventListener('abort', () => { cancelled++; }, { once: true });
  if (scenario === 'slow-headers') await delay(5000, undefined, { signal: options.signal });
  if (scenario === 'concurrent') await delay(250, undefined, { signal: options.signal });
  if (scenario === 'slow-body') {
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('{"data":[')); },
      cancel() { cancelled++; },
    }));
  }
  if (scenario === 'large-response') {
    // UTF-8 bytes, not JS string length; malformed JSON must not mask this error.
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('é'.repeat(300)));
    }, cancel() { cancelled++; } }));
  }
  if (scenario === 'retry' || scenario === 'retry-delay') {
    assert.equal(url.searchParams.get('type'), 'movie');
    assert.equal(url.searchParams.get('limit'), '200');
    if (calls === 1) return Response.json({ code: 'RATE_LIMITED', request_id: 'budget-429' }, {
      status: 429, headers: { 'Retry-After': scenario === 'retry-delay' ? '1' : '0' },
    });
    assert.equal(calls, 2);
  }
  if (scenario === 'problem') return Response.json({ code: 'SYNC_RESET_REQUIRED', request_id: 'budget-410' }, { status: 410 });
  if (url.pathname === '/v1/changes') {
    assert.equal(url.searchParams.get('cursor'), 'opaque_input-123');
    assert.equal(url.searchParams.get('limit'), '500');
    return Response.json({ data: [], next_cursor: 'opaque_output-456', has_more: false });
  }
  if (scenario === 'pages' || scenario === 'aggregate') {
    assert.equal(url.searchParams.get('limit'), '200');
    if (url.pathname === '/v1/library' && process.env.REFRACT_CHECK_FILTERS === '1') {
      assert.equal(url.searchParams.get('type'), 'movie');
      assert.equal(url.searchParams.get('anime'), 'false');
    }
    assert.equal(url.searchParams.get('cursor'), calls === 1 ? null : `page_${calls}`);
    const data = url.pathname.includes('/history/')
      ? [{ kind: 'first_watch', watched_at: null, movie: work }]
      : [{ ...work, title: 'x'.repeat(100) }];
    return page(data, `page_${calls + 1}`);
  }
  if (scenario === 'result') return page([{ ...work, title: 'x'.repeat(150) }]);
  if (scenario === 'bom') return new Response('\uFEFF' + JSON.stringify({ data: [work], next_cursor: null, has_more: false }));
  if (url.pathname === '/v1/watchlist/m_budget' && options.method === 'DELETE') return new Response(null, { status: 204 });
  return page([work]);
};
