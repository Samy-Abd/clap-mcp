import assert from 'node:assert/strict';
let calls = 0;
let deletes = 0;
let requests = 0;
let rateAt;
export async function removeWatchFetch(input, options, scenario, token) {
  const url = new URL(input);
  assert.equal(url.origin, 'https://getrefract.app');
  assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${token}`);
  const checkpoint = url.pathname === '/v1/stats';
  if (checkpoint) {
    assert.equal(deletes, scenario === 'remove-watch-validation' ? 0 : 4);
    if (scenario === 'remove-watch-validation') assert.equal(requests, 0);
    return Response.json({ watch_time: { total_minutes: 0, shows_minutes: 0, anime_minutes: 0, movies_minutes: 0 }, shows: { titles: 0, episodes_watched: 0 }, anime: { titles: 0, episodes_watched: 0 }, movies: { watched: 0 }, streak: { current_days: 0, longest_days: 0, active_today: false }, computed_at: null, refreshing: false });
  }
  requests++;
  assert.equal(options.method, 'DELETE');
  assert.equal(options.body, undefined);
  assert.equal(url.search, '');
  assert.ok(/^\/v1\/history\/(movies\/play_[a-z_]+|episodes\/s_a\/0\/2)$/.test(url.pathname));
  deletes++;
  if (scenario === 'remove-watch-validation') assert.fail('Preview or invalid input reached Refract');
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
