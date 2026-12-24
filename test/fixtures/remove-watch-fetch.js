import assert from 'node:assert/strict';
let calls = 0;
let reads = 0;
let deletes = 0;
let requests = 0;
let rateAt;
let checks = 0;
let continuationTime = Date.now();
if (process.env.REFRACT_TEST_SCENARIO === 'remove-watch-continuations') {
  Date.now = () => continuationTime;
}
const expectedDeletes = {
  'remove-watch-validation': [0],
  'remove-watch-success': [4],
  'remove-watch-errors': [5],
  'remove-watch-continuations': [0, 1],
  'remove-watch-legacy-http': [0],
  'remove-watch-modern-http': [0, 2],
};

// Lectures d’aperçu attendues à chaque point de contrôle : aucune pendant les reprises.
const expectedReads = {
  'remove-watch-validation': [2],
  'remove-watch-success': [4],
  'remove-watch-errors': [5],
  'remove-watch-continuations': [1, 10],
  'remove-watch-legacy-http': [0],
  'remove-watch-modern-http': [2, 2],
};

export async function removeWatchFetch(input, options, scenario, token) {
  const url = new URL(input);
  assert.equal(url.origin, 'https://getrefract.app');
  assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${token}`);
  const checkpoint = url.pathname === '/v1/stats';
  if (checkpoint) {
    assert.equal(reads, expectedReads[scenario][checks]);
    const expected = expectedDeletes[scenario][checks++];
    assert.equal(deletes, expected);
    assert.equal(requests, expected);
    continuationTime += 10 * 60 * 1000;
    return Response.json({ watch_time: { total_minutes: 0, shows_minutes: 0, anime_minutes: 0, movies_minutes: 0 }, shows: { titles: 0, episodes_watched: 0 }, anime: { titles: 0, episodes_watched: 0 }, movies: { watched: 0 }, streak: { current_days: 0, longest_days: 0, active_today: false }, computed_at: null, refreshing: false });
  }
  if (options.method === 'GET') {
    reads++;
    if (url.pathname === '/v1/library/s_a') return Response.json({ type: 'show', ids: { refract: 's_a' }, title: 'Une Série', year: 2020 });
    assert.equal(url.pathname, '/v1/history/movies');
    const movie = { type: 'movie', is_anime: false, ids: { refract: 'm_a' }, title: 'Le Film', year: 2022 };
    const plays = [{ id: 'play_retry', movie, kind: 'rewatch', watched_at: { local: '2026-10-25', tz: null } }];
    return Response.json({ data: plays, next_cursor: null, has_more: false });
  }
  requests++;
  assert.equal(options.method, 'DELETE');
  assert.equal(options.body, undefined);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(url.search, '');
  assert.ok(/^\/v1\/history\/(movies\/play_[a-z_]+|episodes\/s_a\/0\/2)$/.test(url.pathname));
  deletes++;
  assert.ok(deletes <= expectedDeletes[scenario].at(-1), 'Unapproved or extra DELETE reached Refract');
  const id = url.pathname.split('/').at(-1);
  const problem = (status, code, detail, headers = {}) => Response.json({ code, detail, request_id: 'watch/request' }, { status, headers });
  if (id === 'play_retry') {
    calls++;
    if (calls === 1) { rateAt = Date.now(); return problem(429, 'RATE_LIMITED', token, { 'retry-after': '1' }); }
    assert.ok(Date.now() - rateAt >= 900);
  }
  if (id === 'play_first') return problem(409, 'CONFLICT', 'remove_rewatches_first');
  if (id === 'play_import') return problem(409, 'CONFLICT', 'unlisted_rewatches');
  if (id === 'play_secret') return problem(409, 'CONFLICT', token);
  if (id === 'play_scope') return problem(403, 'INSUFFICIENT_SCOPE', token);
  if (id === 'play_wrong') return Response.json({});
  return new Response(null, { status: 204 });
}
