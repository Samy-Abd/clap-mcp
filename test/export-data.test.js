import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, token } from './fixtures/stdio-client.js';
import { csv, headers, record } from './fixtures/export-fetch.js';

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
  assert.equal(tool.annotations.readOnlyHint, true);
  for (const args of [{ dataset: 'games' }, { format: 'xml' }, { list_id: 'list_weekend' }, { dataset: 'list_items' }, { dataset: 'list_items', list_id: '../x' }, { limit: 1 }]) {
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
