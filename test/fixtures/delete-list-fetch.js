import assert from 'node:assert/strict';

const paths = ['retry', 'absent', 'list_weekend', 'scope', 'wrong'].map(id => `/v1/lists/${id}`);
let calls = 0;

export async function deleteListFetch(input, options, scenario, token) {
  const url = new URL(input);
  assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${token}`);
  assert.equal(options.method, 'DELETE');
  assert.equal(url.origin, 'https://getrefract.app');
  assert.equal(options.body, undefined);
  assert.ok(paths.includes(url.pathname), url.pathname);
  if (scenario === 'delete-list-validation') assert.fail('Unexpected request');
  if (url.pathname.endsWith('/retry') && calls++ === 0) return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'retry-after': '0' } });
  if (url.pathname.endsWith('/scope')) return Response.json({ code: 'INSUFFICIENT_SCOPE', request_id: 'list/request' }, { status: 403 });
  if (url.pathname.endsWith('/wrong')) return Response.json({});
  return new Response(null, { status: 204 });
}
