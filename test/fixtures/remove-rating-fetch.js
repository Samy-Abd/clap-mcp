import assert from 'node:assert/strict';

const paths = [
  '/v1/ratings/movies/retry',
  '/v1/ratings/shows/absent',
  '/v1/ratings/episodes/show/0/2',
  '/v1/ratings/movies/scope',
  '/v1/ratings/movies/wrong',
];
let calls = 0;

export async function removeRatingFetch(input, options, scenario, token) {
  const url = new URL(input);
  assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${token}`);
  assert.equal(options.method, 'DELETE');
  assert.equal(url.origin, 'https://getrefract.app');
  assert.equal(options.body, undefined);
  assert.ok(paths.includes(url.pathname), url.pathname);
  if (scenario === 'remove-rating-validation') assert.fail('Unexpected request');
  if (url.pathname.endsWith('/retry') && calls++ === 0) return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'retry-after': '0' } });
  if (url.pathname.endsWith('/scope')) return Response.json({ code: 'INSUFFICIENT_SCOPE', request_id: 'rating/request' }, { status: 403 });
  if (url.pathname.endsWith('/wrong')) return Response.json({});
  return new Response(null, { status: 204 });
}
