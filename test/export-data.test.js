import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerExportData } from '../src/export-data.js';
import { connect, token } from './fixtures/stdio-client.js';
import { BULK_EPISODES, BULK_MOVIES, csv, headers, record } from './fixtures/export-fetch.js';

const call = (client, args = {}) => client.callTool({ name: 'export_data', arguments: args });
function read(result) {
  assert.ok(!result.isError, result.content[0]?.text);
  assert.equal(result.content[0].text, result.structuredContent.data.content);
  assert.equal(JSON.stringify(result).includes(token), false);
  return result.structuredContent.data;
}

test('export_data schema, defaults and conditional list_id through stdio', async t => {
  const client = await connect(t, 'export-empty');
  const tool = (await client.listTools()).tools.find(x => x.name === 'export_data');
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.equal(tool.inputSchema.properties.dataset.default, 'library');
  assert.equal(tool.inputSchema.properties.format.default, 'json');
  assert.equal(tool.inputSchema.properties.limit.default, 500);
  assert.equal(tool.inputSchema.properties.limit.maximum, 2000);
  assert.equal(tool.annotations.readOnlyHint, true);
  for (const args of [{ dataset: 'games' }, { format: 'xml' }, { list_id: 'list_weekend' }, { dataset: 'list_items' }, { dataset: 'list_items', list_id: '../x' },
    { limit: 0 }, { limit: 2001 }, { cursor: '' }, { from: '2026-01-01' }, { dataset: 'history', from: '2026-02-30' },
    { dataset: 'history', from: '2026-02-01', to: '2026-01-01' }]) {
    assert.equal((await call(client, args)).isError, true);
  }
  assert.deepEqual(read(await call(client)), { dataset: 'library', format: 'json', count: 0, content: '[]' });
});

for (const dataset of ['library', 'watchlist', 'history', 'ratings', 'lists', 'list_items']) {
  test(`export_data ${dataset} empty JSON and CSV`, async t => {
    const client = await connect(t, 'export-empty');
    const args = { dataset, ...(dataset === 'list_items' ? { list_id: 'list_weekend' } : {}) };
    assert.deepEqual(read(await call(client, args)), { dataset, format: 'json', count: 0, content: '[]' });
    const data = read(await call(client, { ...args, format: 'csv' }));
    assert.equal(data.count, 0);
    assert.ok(data.content.length > 0);
    assert.equal(data.content.includes('\n'), false);
  });
}

test('export_data exact JSON and stable escaped CSV with formula prefix', async t => {
  const client = await connect(t, 'export-lists');
  assert.deepEqual(read(await call(client, { dataset: 'lists' })), { dataset: 'lists', format: 'json', count: 1, content: JSON.stringify([record]) });
  assert.equal(read(await call(client, { dataset: 'lists', format: 'csv' })).content, csv);
  assert.equal(csv.split('\r\n')[0], headers);
});

test('export_data follows an empty intermediate page', async t => {
  const client = await connect(t, 'export-pages');
  const result = read(await call(client, { dataset: 'lists' }));
  assert.deepEqual(JSON.parse(result.content), [record, { ...record, id: 'list_last' }]);
  assert.equal(result.count, 2);
});

for (const [scenario, code] of [['export-repeat', 'INVALID_RESPONSE'], ['export-error', 'INSUFFICIENT_SCOPE'], ['export-token', 'INVALID_RESPONSE']]) {
  test(`export_data ${scenario} returns no partial export or token`, async t => {
    const client = await connect(t, scenario);
    const result = await call(client, { dataset: 'lists' });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, code);
    assert.equal(result.structuredContent.data, undefined);
    assert.equal(JSON.stringify(result).includes(token), false);
  });
}

for (const [scenario, dataset] of [['library', 'library'], ['export-watchlist', 'watchlist'], ['ratings-all', 'ratings'], ['history', 'history']]) {
  test(`export_data ${dataset} excludes games using existing paginated fixtures`, async t => {
    const client = await connect(t, scenario);
    const rows = JSON.parse(read(await call(client, { dataset })).content);
    assert.ok(rows.length > 0);
    assert.ok(rows.every(row => row.type !== 'game' && row.target !== 'game'));
  });
}

const RESULT_BOUND = 900 * 1024;

async function walk(client, args) {
  const pages = [];
  let cursor;
  do {
    const result = await call(client, { ...args, ...(cursor ? { cursor } : {}) });
    const data = read(result);
    const { next_cursor, has_more } = result.structuredContent;
    assert.equal(has_more, next_cursor !== null);
    pages.push({ ...data, bytes: Buffer.byteLength(JSON.stringify(result)) });
    cursor = next_cursor;
    assert.ok(pages.length < 100, 'pagination sans fin');
  } while (cursor !== null);
  return pages;
}

const bulkKeys = [
  ...Array.from({ length: BULK_MOVIES }, (_, i) => `play_${i + 1}`),
  // Le quatrième épisode est un jeu, donc écarté.
  ...Array.from({ length: BULK_EPISODES }, (_, i) => i + 1).filter(n => n !== 4).map(n => `e${n}`),
];
const key = row => row.id ?? `e${row.episode.number}`;

test('export_data parcourt 10 000 épisodes en JSON sans perte ni doublon', { timeout: 60000 }, async t => {
  const client = await connect(t, 'export-bulk');
  const pages = await walk(client, { dataset: 'history', limit: 2000 });
  assert.ok(pages.length > 1);
  assert.ok(pages.every(page => page.bytes < RESULT_BOUND));
  // La borne en octets coupe avant limit.
  assert.ok(pages[0].count < 2000);
  const rows = pages.flatMap(page => JSON.parse(page.content));
  assert.equal(rows.length, pages.reduce((sum, page) => sum + page.count, 0));
  assert.deepEqual(rows.map(key), bulkKeys);
});

test('export_data parcourt 10 000 épisodes en CSV avec en-têtes par page', { timeout: 60000 }, async t => {
  const client = await connect(t, 'export-bulk');
  // Un limit non multiple de 200 coupe au milieu des pages Refract.
  const pages = await walk(client, { dataset: 'history', format: 'csv', limit: 1234 });
  const keys = [];
  for (const page of pages) {
    const [head, ...lines] = page.content.split('\r\n');
    assert.ok(head.startsWith('type,id,movie,'));
    assert.equal(lines.length, page.count);
    assert.ok(page.count <= 1234);
    assert.ok(page.bytes < RESULT_BOUND);
    for (const line of lines) {
      keys.push(line.startsWith('movie_play') ? line.split(',')[1] : `e${/""number"":(\d+)/.exec(line)[1]}`);
    }
  }
  assert.deepEqual(keys, bulkKeys);
});

test('export_data applique la limite par défaut puis avance ligne à ligne', async t => {
  const client = await connect(t, 'export-bulk');
  const first = await call(client, { dataset: 'history' });
  assert.equal(read(first).count, 500);
  assert.equal(first.structuredContent.has_more, true);
  const one = await call(client, { dataset: 'history', limit: 1 });
  const two = await call(client, { dataset: 'history', limit: 1, cursor: one.structuredContent.next_cursor });
  assert.deepEqual([one, two].map(result => JSON.parse(read(result).content)[0].id), ['play_1', 'play_2']);
});

test('export_data borne les octets de lignes volumineuses', { timeout: 60000 }, async t => {
  const client = await connect(t, 'export-huge');
  const result = await call(client, { dataset: 'history', limit: 2000 });
  assert.ok(read(result).count >= 1 && read(result).count < 100);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < RESULT_BOUND);
  assert.equal(result.structuredContent.has_more, true);
});

test('export_data ne dépasse pas une page quand tout tient, sans curseur', async t => {
  const client = await connect(t, 'export-lists');
  const result = await call(client, { dataset: 'lists', limit: 2 });
  assert.equal(result.structuredContent.next_cursor, null);
  assert.equal(result.structuredContent.has_more, false);
});

test('export_data filtre l’historique par période', async t => {
  const client = await connect(t, 'export-dates');
  const rows = async args => (await walk(client, { dataset: 'history', ...args }))
    .flatMap(page => JSON.parse(page.content)).map(row => row.id ?? `e${row.episode.number}`);
  assert.deepEqual(await rows({ from: '2026-01-01', to: '2026-02-28' }), ['play_1', 'e5', 'e6']);
  assert.deepEqual(await rows({ to: '2025-12-31', limit: 1 }), ['play_2']);
  assert.deepEqual(await rows({ from: '2026-03-01' }), ['play_4']);
  assert.equal((await rows({})).length, 6);
});

test('export_data borne les pages Refract lues et continue après une page vide', async t => {
  const client = await connect(t, 'export-many-pages');
  const pages = await walk(client, { dataset: 'history', from: '2026-01-01' });
  assert.deepEqual(pages.map(page => page.count), [0, 1]);
});

test('export_data refuse un curseur altéré ou réutilisé avec d’autres arguments', async t => {
  const client = await connect(t, 'export-bulk');
  const args = { dataset: 'history', limit: 10 };
  const cursor = (await call(client, args)).structuredContent.next_cursor;
  const forged = `${Buffer.from(JSON.stringify([0, 'https://exemple.test', 0])).toString('base64url')}.${cursor.split('.')[1]}`;
  for (const bad of [
    { ...args, cursor: `${cursor}x` }, { ...args, cursor: cursor.slice(1) }, { ...args, cursor: forged },
    { ...args, cursor: 'abc' }, { ...args, cursor: 'a.b.c' },
    { ...args, cursor, format: 'csv' }, { ...args, cursor, dataset: 'library' },
    { ...args, cursor, from: '2025-01-01' }, { ...args, cursor, to: '2026-01-01' },
  ]) {
    const result = await call(client, bad);
    assert.equal(result.structuredContent.code, 'INVALID_CURSOR', JSON.stringify(bad));
    assert.match(result.structuredContent.message, /cursor/i);
  }
  // limit ne fait pas partie des filtres.
  assert.ok(!(await call(client, { ...args, limit: 20, cursor })).isError);
});

test('export_data adapte la taille des pages à MCP_MAX_RESULT_BYTES', async () => {
  const registered = {};
  registerExportData({ registerTool: (name, config, handler) => { registered[name] = handler; } }, {
    containsCredential: () => false,
    libraryPage: async () => ({
      data: Array.from({ length: 200 }, (_, index) => ({ type: 'movie', is_anime: false, ids: { refract: `m_${index}` }, title: 'x'.repeat(200), status: 'planned' })),
      next_cursor: null, has_more: false,
    }),
  }, 40_000);
  const result = await registered.export_data({ dataset: 'library', format: 'json', limit: 500 }, {});
  assert.ok(result.structuredContent.data.count > 0);
  assert.equal(result.structuredContent.has_more, true);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 40_000);
});
