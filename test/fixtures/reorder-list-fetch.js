import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
let calls = 0;
let listCalls = 0;
let itemCalls = 0;
let firstBody;
let limitedAt;
const timestamp = '2026-10-27T20:41:55.120Z';
const item = id => ({ type: 'movie', is_anime: false, ids: { refract: id, tmdb: null, imdb: null, tvdb: null }, title: null, original_title: null, year: null, position: 1, note: null, added_at: timestamp });
export function reorderListFetch(input, options, scenario, token) {
  const url = new URL(input);
  const headers = new Headers(options.headers);
  assert.equal(headers.get('authorization'), `Bearer ${token}`);
  assert.equal(options.redirect, 'error');
  const listId = scenario === 'reorder-list-reserved' ? '__proto__' : 'list_weekend';
  if (url.pathname === '/v1/lists') {
    assert.equal(options.method, 'GET');
    assert.equal(url.searchParams.get('limit'), '200');
    listCalls++;
    const visibility = scenario === 'reorder-list-public' ? 'public' : scenario === 'reorder-list-followers' ? 'followers' : scenario === 'reorder-list-unknown' ? 'other' : scenario === 'reorder-list-retry-shared' && listCalls > 1 ? 'public' : 'private';
    return Response.json({ data: [{ id: listId, name: 'Week-end', description: null, visibility, is_smart: false, item_count: 2, url: null, created_at: timestamp, updated_at: timestamp }], next_cursor: null, has_more: false });
  }
  if (url.pathname === `/v1/lists/${listId}/items`) {
    assert.equal(url.searchParams.get('limit'), '200');
    itemCalls++;
    if (scenario === 'reorder-list-cycle') return Response.json({ data: [], next_cursor: 'same', has_more: true });
    if (scenario === 'reorder-list-changed' && itemCalls > 2) return Response.json({ data: [item('m_a')], next_cursor: null, has_more: false });
    const cursor = url.searchParams.get('cursor');
    return Response.json(cursor ? { data: [item('m_a')], next_cursor: null, has_more: false } : { data: [item('s_z')], next_cursor: 'next', has_more: true });
  }
  assert.equal(url.pathname, `/v1/lists/${listId}/order`);
  if (process.env.REFRACT_TEST_WRITE_LOG) appendFileSync(process.env.REFRACT_TEST_WRITE_LOG, 'PUT\n');
  assert.equal(options.method, 'PUT');
  assert.equal(headers.get('content-type'), 'application/json');
  assert.equal(headers.get('idempotency-key'), null);
  const body = JSON.parse(options.body);
  assert.deepEqual(Object.keys(body), ['ids']);
  assert.deepEqual(body.ids, scenario === 'reorder-list-max' ? Array.from({ length: 20000 }, (_, i) => `m_${i}`) : scenario === 'reorder-list-one' ? ['a'.repeat(64)] : ['s_z', 'm_a']);
  calls++;
  if (['reorder-list-retry', 'reorder-list-retry-shared'].includes(scenario) && calls === 1) {
    firstBody = options.body;
    limitedAt = Date.now();
    return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: { 'Retry-After': scenario === 'reorder-list-retry' ? '1' : '0' } });
  }
  if (scenario === 'reorder-list-retry') {
    assert.equal(calls, 2);
    assert.equal(options.body, firstBody);
    assert.ok(Date.now() - limitedAt >= 900);
  }
  if (['reorder-list-stale', 'reorder-list-recovery', 'reorder-list-changed', 'reorder-list-cycle', 'reorder-list-conflicts', 'reorder-list-reserved'].includes(scenario) && (calls === 1 || (scenario === 'reorder-list-conflicts' && calls === 2))) return Response.json({ code: 'CONFLICT', detail: 'stale_item_set', request_id: 'order/409' }, { status: 409 });
  if (scenario === 'reorder-list-smart') return Response.json({ code: 'SMART_LIST_UNSUPPORTED', request_id: 'order/422' }, { status: 422 });
  if (scenario === 'reorder-list-invalid') return Response.json({ ids: body.ids });
  return new Response(null, { status: 204 });
}
