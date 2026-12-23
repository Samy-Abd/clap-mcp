import assert from 'node:assert/strict';
let calls = 0;
let firstBody;
let limitedAt;
export function reorderListFetch(input, options, scenario, token) {
  const headers = new Headers(options.headers);
  assert.equal(String(input), 'https://getrefract.app/v1/lists/list_weekend/order');
  assert.equal(options.method, 'PUT');
  assert.equal(headers.get('authorization'), `Bearer ${token}`);
  assert.equal(headers.get('content-type'), 'application/json');
  assert.equal(headers.get('idempotency-key'), null);
  assert.equal(options.redirect, 'error');
  const body = JSON.parse(options.body);
  assert.deepEqual(Object.keys(body), ['ids']);
  assert.deepEqual(body.ids, scenario === 'reorder-list-max' ? Array.from({ length: 20000 }, (_, i) => `m_${i}`) : scenario === 'reorder-list-one' ? ['a'.repeat(64)] : ['s_z', 'm_a']);
  calls++;
  if (scenario === 'reorder-list-retry' && calls === 1) {
    firstBody = options.body;
    limitedAt = Date.now();
    return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'Retry-After': '1' } });
  }
  if (scenario === 'reorder-list-retry') {
    assert.equal(calls, 2);
    assert.equal(options.body, firstBody);
    assert.ok(Date.now() - limitedAt >= 900);
  } else assert.equal(calls, 1);
  if (scenario === 'reorder-list-stale') return Response.json({ code: 'CONFLICT', detail: 'stale_item_set', request_id: 'order/409' }, { status: 409 });
  if (scenario === 'reorder-list-smart') return Response.json({ code: 'SMART_LIST_UNSUPPORTED', request_id: 'order/422' }, { status: 422 });
  if (scenario === 'reorder-list-invalid') return Response.json({ ids: body.ids });
  return new Response(null, { status: 204 });
}
