import assert from 'node:assert/strict';

export const headers = 'id,name,description,visibility,is_smart,item_count,url,created_at,updated_at';
export const record = {
  id: 'list_weekend', name: '=SUM(1,2)', description: 'Un "film",\npuis deux',
  visibility: 'private', is_smart: false, item_count: 0, url: null,
  created_at: '2026-10-27T20:41:55Z', updated_at: '2026-10-27T20:41:55Z',
};
export const csv = headers + '\r\nlist_weekend,"\'=SUM(1,2)","Un ""film"",\npuis deux",private,false,0,,2026-10-27T20:41:55Z,2026-10-27T20:41:55Z';

export function exportFetch(input, options, scenario, token) {
  const url = new URL(input);
  assert.equal(url.origin, 'https://getrefract.app');
  assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${token}`);
  assert.equal(options.method ?? 'GET', 'GET');
  assert.equal(url.searchParams.get('limit'), '200');
  assert.ok(['/v1/library', '/v1/watchlist', '/v1/history/movies', '/v1/history/episodes', '/v1/ratings', '/v1/lists', '/v1/lists/list_weekend/items'].includes(url.pathname));
  const cursor = url.searchParams.get('cursor');
  let data = [], next_cursor = null;
  if (scenario === 'export-watchlist') data = [
    { type: 'show', is_anime: true, status: 'planned', ids: { refract: 's_a' } },
    { type: 'movie', status: 'completed', ids: { refract: 'm_done' } },
    { type: 'game', status: 'planned', ids: { refract: 'g_a' } },
  ];
  if (scenario === 'export-lists') data = [record];
  if (scenario === 'export-token') data = [{ ...record, description: token }];
  if (scenario === 'export-pages' || scenario === 'export-repeat' || scenario === 'export-error') {
    if (!cursor) { data = [record]; next_cursor = 'empty'; }
    else if (cursor === 'empty') next_cursor = scenario === 'export-repeat' ? 'empty' : 'last';
    else {
      assert.equal(cursor, 'last');
      if (scenario === 'export-error') return Response.json({ code: 'INSUFFICIENT_SCOPE', request_id: 'export/403' }, { status: 403 });
      data = [{ ...record, id: 'list_last' }];
    }
  }
  return Response.json({ data, next_cursor, has_more: next_cursor !== null });
}
