import assert from 'node:assert/strict';

const episode = '/v1/ratings/episodes/show/0/2';
const work = id => `/v1/library/${id}`;
const writes = [
  work('retry'), '/v1/ratings/movies/retry', '/v1/ratings/movies/retry',
  work('absent'), '/v1/ratings/shows/absent',
  work('show'), episode,
  work('scope'), '/v1/ratings/movies/scope',
  work('wrong'), '/v1/ratings/movies/wrong',
];
const expectedCalls = {
  'remove-rating-validation': [work('retry'), '/v1/stats'],
  'remove-rating-success': [work('retry'), '/v1/stats', ...writes, '/v1/stats'],
  'remove-rating-continuations': [...Array(7).fill(work('show')), '/v1/stats', episode, '/v1/stats'],
  'remove-rating-legacy-http': ['/v1/stats'],
  'remove-rating-modern-http': [work('show'), work('show'), '/v1/stats', episode, '/v1/stats'],
};
let callIndex = 0;
let rateAt;

export async function removeRatingFetch(input, options, scenario, token) {
  const url = new URL(input);
  assert.equal(url.origin, 'https://getrefract.app');
  assert.equal(url.search, '');
  assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${token}`);
  assert.equal(url.pathname, expectedCalls[scenario][callIndex++]);
  if (url.pathname === '/v1/stats') {
    assert.equal(options.method, 'GET');
    return Response.json({
      watch_time: { total_minutes: 0, shows_minutes: 0, anime_minutes: 0, movies_minutes: 0 },
      shows: { titles: 0, episodes_watched: 0 }, anime: { titles: 0, episodes_watched: 0 }, movies: { watched: 0 },
      streak: { current_days: 0, longest_days: 0, active_today: false }, computed_at: null, refreshing: false,
    });
  }
  if (url.pathname.startsWith('/v1/library/')) {
    assert.equal(options.method, 'GET');
    const id = url.pathname.split('/').at(-1);
    if (id === 'absent') return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
    return Response.json({ type: id === 'show' ? 'show' : 'movie', ids: { refract: id }, title: 'Le Film', year: 2022 });
  }
  assert.equal(options.method, 'DELETE');
  assert.equal(options.body, undefined);
  assert.ok(options.signal instanceof AbortSignal);
  if (url.pathname.endsWith('/retry')) {
    if (rateAt === undefined) {
      rateAt = Date.now();
      return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'retry-after': '1' } });
    }
    assert.ok(Date.now() - rateAt >= 900);
  }
  if (url.pathname.endsWith('/scope')) {
    return Response.json({ code: 'INSUFFICIENT_SCOPE', request_id: 'rating/request', detail: token }, { status: 403 });
  }
  if (url.pathname.endsWith('/wrong')) return Response.json({});
  return new Response(null, { status: 204 });
}
