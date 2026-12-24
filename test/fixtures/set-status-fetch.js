import assert from 'node:assert/strict';

let index = 0;
const modern = [
  ...Array.from({ length: 7 }, () => ['GET', 'm_a']), ['PUT', 'm_a', 'completed'],
  ['GET', 'unknown'], ['PUT', 'unknown', 'completed'], ['GET', 's_a'], ['PUT', 's_a', 'completed'],
  ...['planned', 'in_progress', 'on_hold', 'dropped', 'up_to_date'].map(status => ['PUT', 's_a', status]),
  ...['denied', 'invalid_token', 'server', 'other404', 'invalid', 'wrong_id', 'secret_response', 'rate'].map(id => ['GET', id]),
];
const legacy = [
  ['GET', 'm_a'], ['GET', 'unknown'], ['GET', 's_a'], ['PUT', 's_a', 'completed'],
  ...['planned', 'in_progress', 'on_hold', 'dropped', 'up_to_date'].map(status => ['PUT', 's_a', status]),
];

export function statusApprovalFetch(input, options, scenario, token) {
  const url = new URL(input);
  assert.equal(url.origin, 'https://getrefract.app');
  assert.equal(url.search, '');
  assert.equal(options.redirect, 'error');
  const headers = new Headers(options.headers);
  assert.equal(headers.get('authorization'), `Bearer ${token}`);
  const plan = scenario === 'status-approval-legacy' ? legacy : modern;
  if (url.pathname === '/v1/stats') {
    assert.equal(index, plan.length, `Unexpected request sequence: ${index}/${plan.length}`);
    return Response.json({
      watch_time: { total_minutes: 0, shows_minutes: 0, anime_minutes: 0, movies_minutes: 0 },
      shows: { titles: 0, episodes_watched: 0 }, anime: { titles: 0, episodes_watched: 0 },
      movies: { watched: 0 }, streak: { current_days: 0, longest_days: 0, active_today: false },
      computed_at: null, refreshing: false,
    });
  }
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.signal.aborted, false);
  assert.match(url.pathname, /^\/v1\/library\/[A-Za-z0-9_-]+$/);
  const id = url.pathname.split('/').at(-1);
  const step = [options.method, id];
  if (options.method === 'PUT') {
    assert.equal(headers.has('idempotency-key'), false);
    assert.equal(headers.get('content-type'), 'application/json');
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body), ['status']);
    step.push(body.status);
  } else assert.equal(options.body, undefined);
  assert.deepEqual(step, plan[index++]);
  const errors = {
    unknown: [404, 'NOT_FOUND'], denied: [403, 'INSUFFICIENT_SCOPE'],
    invalid_token: [401, 'INVALID_TOKEN'], rate: [429, 'RATE_LIMITED'],
    server: [500, 'SERVER_ERROR'], other404: [404, 'OTHER_NOT_FOUND'],
  };
  if (options.method === 'GET' && errors[id]) {
    const [status, code] = errors[id];
    return Response.json({ code, request_id: `status/${id}` }, {
      status, headers: status === 429 ? { 'retry-after': '120' } : undefined,
    });
  }
  return Response.json({
    type: id === 's_a' ? 'show' : id === 'invalid' ? 'game' : 'movie',
    ids: { refract: id === 'wrong_id' ? 'other' : id },
    title: id === 'secret_response' ? token : null,
    status: step[2] ?? 'planned',
  }, { status: options.method === 'PUT' && id === 'unknown' ? 201 : 200 });
}
