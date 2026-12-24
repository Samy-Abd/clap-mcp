import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, token } from './fixtures/stdio-client.js';
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { failed } from './fixtures/error-body.js';
const call = (client, args, retry, options) => client.callTool({ name: 'reorder_list', arguments: args, ...retry }, options);

test('reorder_list exposes a strict schema and rejects invalid sets before API access', { timeout: 30000 }, async t => {
  const client = await connect(t, 'reorder-list-invalid-arguments');
  const tool = (await client.listTools()).tools.find(tool => tool.name === 'reorder_list');
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required, ['id', 'ids']);
  assert.match(tool.description, /lists:write/);
  assert.equal(tool.annotations.destructiveHint, true);
  for (const fields of [{ id: '' }, { id: 'a'.repeat(65) }, { id: '../x' }, { ids: [] }, { ids: Array.from({ length: 20001 }, (_, i) => `m_${i}`) }, { ids: ['m', 'm'] }, { ids: [''] }, { ids: ['a'.repeat(65)] }, { ids: ['../x'] }, { ids: [1] }, { ids: null }, { extra: true }, { confirm: true }]) {
    const result = await call(client, { id: 'list_weekend', ids: ['s_z', 'm_a'], ...fields });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  assert.equal((await call(client, {})).isError, true);
});
for (const [scenario, ids, expected] of [
  ['success', ['s_z', 'm_a']], ['one', ['a'.repeat(64)]],
  ['max', Array.from({ length: 20000 }, (_, i) => `m_${i}`)], ['retry', ['s_z', 'm_a']],
  ['stale', ['s_z', 'm_a'], { code: 'CONFLICT', detail: 'stale_item_set', request_id: 'order/409' }],
  ['smart', ['s_z', 'm_a'], { code: 'SMART_LIST_UNSUPPORTED', request_id: 'order/422' }],
  ['invalid', ['s_z', 'm_a'], { code: 'INVALID_RESPONSE' }],
]) test(`reorder_list ${scenario}`, { timeout: 30000 }, async t => {
  const client = await connect(t, `reorder-list-${scenario}`);
  const result = await call(client, { id: 'list_weekend', ids });
  assert.equal(Boolean(result.isError), Boolean(expected), result.content[0]?.text);
  assert.deepEqual(result.structuredContent, failed(expected ?? { data: { id: 'list_weekend', ids } }));
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
});

const form = { versionNegotiation: { mode: { pin: '2026-07-28' } }, capabilities: { elicitation: { form: {} } }, inputRequired: { autoFulfill: false } };
const args = { id: 'list_weekend', ids: ['s_z', 'm_a'] };
const key = 'confirm_list_reorder';
const resume = (client, state, value = args) => call(client, value, { requestState: state, inputResponses: { [key]: { action: 'accept', content: { confirm: true } } } });
async function preview(client, value = args) {
  const result = await call(client, value, undefined, { allowInputRequired: true });
  assert.equal(result.resultType, 'input_required', JSON.stringify(result));
  assert.match(result.inputRequests[key].params.message, /list_weekend.*2 title\(s\).*relative order/s);
  return result.requestState;
}
for (const visibility of ['public', 'followers', 'unknown']) test(`reorder_list demande un accord pour ${visibility}`, { timeout: 30000 }, async t => {
  const client = await connect(t, `reorder-list-${visibility}`, { options: form });
  const state = await preview(client);
  assert.equal((await resume(client, state, { ...args, ids: [...args.ids].reverse() })).structuredContent.code, 'INVALID_CONFIRMATION');
  assert.deepEqual((await resume(client, state)).structuredContent, { data: args });
  assert.equal((await resume(client, state)).structuredContent.code, 'INVALID_CONFIRMATION');
});
test('reorder_list revalide les pages après conflit avant la confirmation et avant PUT', { timeout: 30000 }, async t => {
  const client = await connect(t, 'reorder-list-recovery', { options: form });
  assert.equal((await call(client, args)).structuredContent.detail, 'stale_item_set');
  const state = await preview(client);
  assert.deepEqual((await resume(client, state)).structuredContent, { data: args });
});
for (const [scenario, code] of [['changed', 'STALE_ITEM_SET'], ['cycle', 'INVALID_RESPONSE']]) test(`reorder_list refuse une reprise ${scenario}`, { timeout: 30000 }, async t => {
  const client = await connect(t, `reorder-list-${scenario}`, { options: form });
  assert.equal((await call(client, args)).structuredContent.detail, 'stale_item_set');
  if (scenario === 'cycle') assert.equal((await call(client, args, undefined, { allowInputRequired: true })).structuredContent.code, code);
  else assert.equal((await resume(client, await preview(client))).structuredContent.code, code);
});
test('reorder_list ne rejoue pas un 429 si la liste devient publique', { timeout: 30000 }, async t => {
  const client = await connect(t, 'reorder-list-retry-shared');
  assert.equal((await call(client, args)).structuredContent.code, 'RATE_LIMITED');
});

test('reorder_list invalide les accords précédents après un nouveau conflit', { timeout: 30000 }, async t => {
  const client = await connect(t, 'reorder-list-conflicts', { options: form });
  assert.equal((await call(client, args)).structuredContent.detail, 'stale_item_set');
  const old = await preview(client);
  const current = await preview(client);
  assert.equal((await resume(client, current)).structuredContent.detail, 'stale_item_set');
  assert.equal((await resume(client, old)).structuredContent.code, 'INVALID_CONFIRMATION');
  assert.deepEqual((await resume(client, await preview(client))).structuredContent, { data: args });
});

test('reorder_list conserve un accord partagé après redémarrage', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'refract-reorder-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { MCP_APPROVAL_STATE_DIR: dir };
  const first = await connect(t, 'reorder-list-public', { options: form, env });
  const state = await preview(first);
  await first.close();
  const second = await connect(t, 'reorder-list-public', { options: form, env });
  assert.deepEqual((await resume(second, state)).structuredContent, { data: args });
  assert.equal((await resume(second, state)).structuredContent.code, 'INVALID_CONFIRMATION');
});

test('la garde après conflit et son accord survivent aux redémarrages', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'refract-reorder-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { MCP_APPROVAL_STATE_DIR: dir };
  const first = await connect(t, 'reorder-list-recovery', { options: form, env });
  assert.equal((await call(first, args)).structuredContent.detail, 'stale_item_set');
  await first.close();
  const second = await connect(t, 'reorder-list-success', { options: form, env });
  const state = await preview(second);
  await second.close();
  const third = await connect(t, 'reorder-list-success', { options: form, env });
  assert.deepEqual((await resume(third, state)).structuredContent, { data: args });
});

test('un nouveau conflit après redémarrage invalide un ancien accord', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'refract-reorder-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { MCP_APPROVAL_STATE_DIR: dir };
  const first = await connect(t, 'reorder-list-recovery', { options: form, env });
  assert.equal((await call(first, args)).structuredContent.detail, 'stale_item_set');
  const old = await preview(first);
  await first.close();
  const second = await connect(t, 'reorder-list-conflicts', { options: form, env });
  const current = await preview(second);
  assert.equal((await resume(second, current)).structuredContent.detail, 'stale_item_set');
  assert.equal((await resume(second, old)).structuredContent.code, 'INVALID_CONFIRMATION');
});

test('la perte du registre invalide un accord sans écriture', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'refract-reorder-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { MCP_APPROVAL_STATE_DIR: dir };
  const first = await connect(t, 'reorder-list-public', { options: form, env });
  const state = await preview(first);
  await first.close();
  const files = await readdir(dir);
  for (const file of files) {
    const contents = await readFile(join(dir, file), 'utf8');
    assert.ok(!contents.includes('list_weekend') && !contents.includes(token));
    if (JSON.parse(JSON.parse(contents).payload).epoch) await rm(join(dir, file));
  }
  const log = join(dir, 'writes.log');
  const second = await connect(t, 'reorder-list-public', { options: form, env: { ...env, REFRACT_TEST_WRITE_LOG: log } });
  assert.equal((await resume(second, state)).structuredContent.code, 'INVALID_CONFIRMATION');
  await assert.rejects(access(log), { code: 'ENOENT' });
});

test('la garde mémoire accepte un identifiant réservé comme __proto__', { timeout: 30000 }, async t => {
  const client = await connect(t, 'reorder-list-reserved', { options: form });
  const value = { ...args, id: '__proto__' };
  assert.equal((await call(client, value)).structuredContent.detail, 'stale_item_set');
  const result = await call(client, value, undefined, { allowInputRequired: true });
  assert.equal(result.resultType, 'input_required');
  assert.deepEqual((await resume(client, result.requestState, value)).structuredContent, { data: value });
});
