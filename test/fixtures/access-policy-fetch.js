import assert from 'node:assert/strict';

let calls = 0;
const timestamp = '2026-10-27T20:41:55Z';
const list = {
  id: 'list_a', name: 'Liste', description: 'Description', visibility: 'private',
  is_smart: false, item_count: 0, url: null, created_at: timestamp, updated_at: timestamp,
};
const page = data => Response.json({ data, next_cursor: null, has_more: false });

// Every attempted Refract request is counted, including unsupported requests.
// get_stats exposes that count through its normal validated response shape.
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  if (url.pathname !== '/v1/stats') calls++;
  assert.equal(url.origin, 'https://getrefract.app');
  assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${process.env.REFRACT_TOKEN}`);
  if (url.pathname === '/v1/stats') return Response.json({
    watch_time: { total_minutes: 0, shows_minutes: 0, anime_minutes: 0, movies_minutes: 0 },
    shows: { titles: 0, episodes_watched: 0 }, anime: { titles: 0, episodes_watched: 0 },
    movies: { watched: calls }, streak: { current_days: 0, longest_days: 0, active_today: false },
    computed_at: null, refreshing: false,
  });
  const method = options.method ?? 'GET';
  if (method === 'GET') {
    if (url.pathname === '/v1/lists') return page([list]);
    if (/^\/v1\/(library|watchlist|history\/(movies|episodes)|ratings|lists\/list_a\/items)$/.test(url.pathname)) return page([]);
  }
  const body = options.body ? JSON.parse(options.body) : {};
  if (url.pathname === '/v1/lists' && method === 'POST') return Response.json({ ...list, ...body, description: body.description ?? null }, { status: 201 });
  if (url.pathname === '/v1/lists/list_a' && method === 'PATCH') return Response.json({ ...list, ...body });
  if (url.pathname === '/v1/lists/list_a/items/m_a' && method === 'PUT') return Response.json({
    type: 'movie', is_anime: false, ids: { refract: 'm_a', tmdb: null, imdb: null, tvdb: null },
    title: 'Film', original_title: null, year: null, position: 0, note: null, added_at: timestamp,
  });
  if (url.pathname === '/v1/watchlist/m_a' && method === 'PUT') return Response.json({ type: 'movie', ids: { refract: 'm_a' }, status: 'planned' });
  throw new Error('Unexpected mocked Refract call');
};
