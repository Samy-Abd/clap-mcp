import assert from 'node:assert/strict';

export const headers = 'id,name,description,visibility,is_smart,item_count,url,created_at,updated_at';
export const record = {
  id: 'list_weekend', name: '=SUM(1,2)', description: 'Un "film",\npuis deux',
  visibility: 'private', is_smart: false, item_count: 0, url: null,
  created_at: '2026-10-27T20:41:55Z', updated_at: '2026-10-27T20:41:55Z',
};
export const csv = headers + '\r\nlist_weekend,"\'=SUM(1,2)","Un ""film"",\npuis deux",private,false,0,,2026-10-27T20:41:55Z,2026-10-27T20:41:55Z';

export const BULK_EPISODES = 10000;
export const BULK_MOVIES = 450;
const paris = (day) => ({ local: day, tz: 'Europe/Paris' });

// Identifiants uniques et vérifiables : épisode n (1..10000), film play_n.
function bulk(path, cursor, note) {
  const movies = path === '/v1/history/movies';
  const total = movies ? BULK_MOVIES : BULK_EPISODES;
  const start = cursor ? Number(cursor.slice(1)) : 0;
  const data = [];
  for (let n = start + 1; n <= Math.min(start + 200, total); n += 1) {
    data.push(movies
      ? { id: `play_${n}`, movie: { type: 'movie', ids: { refract: `m_${n}` }, title: note }, watched_at: paris('2024-05-01') }
      : { show: { type: 'show', ids: { refract: 's_bulk' }, title: note }, episode: { season: 1, number: n }, watched_at: paris('2025-05-01') });
  }
  // Une entrée inconnue dans la page décale les positions sans produire de ligne.
  if (!movies && start === 0) data[3] = { ...data[3], show: { ...data[3].show, type: 'game' } };
  return { data, next: start + 200 < total ? `p${start + 200}` : null };
}

// Dates dans un ordre non chronologique, plus une entrée sans date.
function dated(path, cursor, many) {
  const movies = path === '/v1/history/movies';
  const entry = (n, day) => (movies
    ? { id: `play_${n}`, movie: { type: 'movie', ids: { refract: `m_${n}` } }, watched_at: day && paris(day) }
    : { show: { type: 'show', ids: { refract: 's_a' } }, episode: { season: 1, number: n }, watched_at: day && paris(day) });
  if (many) {
    const page = cursor ? Number(cursor.slice(1)) : 1;
    const last = !movies && page === 30;
    return { data: last ? [entry(1, '2026-03-01')] : [entry(page, '2020-01-01')], next: !movies && page < 30 ? `p${page + 1}` : null };
  }
  return movies
    ? { data: [entry(1, '2026-01-31'), entry(2, '2025-12-31'), entry(3, null), entry(4, '2026-03-01')], next: null }
    : { data: [entry(5, '2026-02-28T23:30:00+01:00'), entry(6, '2026-01-01')], next: null };
}

export function exportFetch(input, options, scenario, token) {
  const url = new URL(input);
  assert.equal(url.origin, 'https://getrefract.app');
  assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${token}`);
  assert.equal(options.method ?? 'GET', 'GET');
  assert.equal(url.searchParams.get('limit'), '200');
  assert.ok(['/v1/library', '/v1/watchlist', '/v1/history/movies', '/v1/history/episodes', '/v1/ratings', '/v1/lists', '/v1/lists/list_weekend/items'].includes(url.pathname));
  const cursor = url.searchParams.get('cursor');
  if (['export-bulk', 'export-huge', 'export-dates', 'export-many-pages'].includes(scenario)) {
    const note = scenario === 'export-huge' ? 'é'.repeat(3000) : 'x'.repeat(100);
    const page = scenario === 'export-bulk' || scenario === 'export-huge'
      ? bulk(url.pathname, cursor, note) : dated(url.pathname, cursor, scenario === 'export-many-pages');
    return Response.json({ data: page.data, next_cursor: page.next, has_more: page.next !== null });
  }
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
