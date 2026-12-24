import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, token } from './fixtures/stdio-client.js';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { failed } from './fixtures/error-body.js';

const id = 'm_remove';
const key = 'confirm_library_removal';
const timeout = 10000;
const capabilities = { elicitation: { form: {} } };
const acceptance = { action: 'accept', content: { confirm: true } };
const modern = {
  versionNegotiation: { mode: { pin: '2026-07-28' } },
  capabilities,
  inputRequired: { autoFulfill: false },
};

function call(client, args, continuation, options) {
  return client.callTool({ name: 'remove_from_library', arguments: args, ...continuation }, options);
}

function readResult(result, isError = false) {
  assert.equal(Boolean(result.isError), isError, result.content[0]?.text);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, 'text');
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

function assertForm(params, workId) {
  assert.equal(params.mode, 'form');
  assert.match(params.message, /^Titre (Refract :|non vérifié)/);
  assert.ok(params.message.includes(`ID ${workId}. Retrait de la bibliothèque`), params.message);
  assert.match(params.message, /irréversible.*statut.*visionnages.*épisodes.*séances.*note.*critique.*Confirmez-vous/);
  assert.doesNotMatch(params.message, /[\p{Cc}\p{Cf}]/u);
  assert.ok(!params.requestedSchema.required?.includes("confirm"));
  assert.equal(params.requestedSchema.properties.confirm.type, 'boolean');
  assert.equal(params.requestedSchema.properties.confirm.default, undefined);
  assert.ok(!JSON.stringify(params).includes(token));
}

async function preview(client, workId = id) {
  const result = await call(client, { id: workId }, undefined, { allowInputRequired: true });
  assert.equal(result.resultType, 'input_required', result.content?.[0]?.text);
  assert.match(result.requestState, /^[a-f0-9-]{36}$/);
  assert.deepEqual(Object.keys(result.inputRequests), [key]);
  const { method, params } = result.inputRequests[key];
  assert.equal(method, 'elicitation/create');
  assertForm(params, workId);
  return result.requestState;
}

function resume(client, workId, requestState, response = acceptance) {
  return call(client, { id: workId }, { requestState, inputResponses: { [key]: response } });
}

async function verifyFetches(client) {
  // The stats fixture answers only if all previous fetches matched the scenario.
  readResult(await client.callTool({ name: 'get_stats', arguments: {} }));
}

test('remove_from_library conserve et revalide son observation après redémarrage', { timeout: 15000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'refract-library-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { MCP_APPROVAL_STATE_DIR: dir };
  for (const [scenario, expected] of [['resume', undefined], ['stale', 'STALE_LIBRARY_ENTRY']]) {
    const first = await connect(t, 'remove-from-library-persistent-preview', { options: modern, env });
    const state = await preview(first);
    await first.close();
    const files = await readdir(dir);
    const disk = await readFile(join(dir, files.find(name => name.endsWith('.json'))), 'utf8');
    assert.ok(!disk.includes('Le Film'));
    assert.ok(!disk.includes(token));
    const restarted = await connect(t, `remove-from-library-persistent-${scenario}`, { options: modern, env });
    const result = readResult(await resume(restarted, id, state), Boolean(expected));
    if (expected) assert.equal(result.code, expected);
    else assert.deepEqual(result, { data: { id, in_library: false } });
    await restarted.close();
  }
});

test('remove_from_library validates its id-only schema and requires an elicitation-capable stdio client', { timeout }, async (t) => {
  const client = await connect(t, 'remove-from-library-validation');
  const tool = (await client.listTools()).tools.find(({ name }) => name === 'remove_from_library');
  assert.match(tool.description, /library:write.*history:write.*ratings:write.*formulaire MCP/);
  assert.deepEqual(tool.annotations, {
    readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true,
  });
  const { properties, required, additionalProperties } = tool.inputSchema;
  assert.deepEqual(Object.keys(properties), ['id']);
  assert.deepEqual(required, ['id']);
  assert.equal(additionalProperties, false);
  assert.equal(properties.id.type, 'string');
  assert.deepEqual([properties.id.minLength, properties.id.maxLength], [1, 64]);
  assert.equal(properties.id.pattern, '^[A-Za-z0-9_-]{1,64}$');

  for (const args of [
    {}, { id: '' }, { id: 123 }, { id: 'm/a' }, { id: 'é' }, { id: 'A'.repeat(65) },
    { id, confirm: false }, { id, confirm: true }, { id, confirmation_id: 'old' }, { id, action: 'remove' },
  ]) {
    const result = await call(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /invalid arguments|validation error/i, JSON.stringify(args));
  }
  const unavailable = await call(client, { id: 'A_0-'.repeat(16) });
  assert.equal(unavailable.isError, true);
  assert.match(unavailable.content[0].text, /did not declare the required capability/);
  await verifyFetches(client);
});

test('remove_from_library previews bounded details, honors Retry-After and accepts 204 for stable absence', { timeout }, async (t) => {
  const prompts = [
    [id, { action: 'decline' }], [id, acceptance], ['m_absent', acceptance],
  ];
  const client = await connect(t, 'remove-from-library-confirmation', {
    options: { capabilities },
    onElicit({ params }) {
      const [workId, answer] = prompts.shift();
      assertForm(params, workId);
      if (workId === id) assert.ok(params.message.includes(`Titre Refract : "Le Film  ${'A'.repeat(111)}…" (film, 2022)`), params.message);
      else assert.match(params.message, /actuellement absente de la bibliothèque/);
      return answer;
    },
  });

  assert.equal(readResult(await call(client, { id }), true).code, 'INVALID_CONFIRMATION');
  await verifyFetches(client);
  for (const workId of [id, 'm_absent']) {
    assert.deepEqual(readResult(await call(client, { id: workId })), { data: { id: workId, in_library: false } });
  }
  assert.deepEqual(prompts, []);
  await verifyFetches(client);
});

test('remove_from_library rejects mismatches, missing or refused approvals and replay', { timeout }, async (t) => {
  const client = await connect(t, 'remove-from-library-continuations', { options: modern });
  assert.equal(readResult(await resume(client, id, 'unknown'), true).code, 'INVALID_CONFIRMATION');
  for (const response of [
    { action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: { confirm: false } },
    { action: 'accept', content: { confirm: true, extra: true } },
  ]) {
    const requestState = await preview(client);
    assert.equal(readResult(await resume(client, id, requestState, response), true).code, 'INVALID_CONFIRMATION');
    assert.equal(readResult(await resume(client, id, requestState), true).code, 'INVALID_CONFIRMATION');
  }

  const requestState = await preview(client);
  assert.equal(readResult(await resume(client, 's_other', requestState), true).code, 'INVALID_CONFIRMATION');
  await verifyFetches(client);
  const results = await Promise.all([resume(client, id, requestState), resume(client, id, requestState)]);
  assert.deepEqual(readResult(results.find(({ isError }) => !isError)), { data: { id, in_library: false } });
  assert.equal(readResult(results.find(({ isError }) => isError), true).code, 'INVALID_CONFIRMATION');
  assert.equal(readResult(await resume(client, id, requestState), true).code, 'INVALID_CONFIRMATION');
  await verifyFetches(client);
});

test('remove_from_library blocks stale observations at approval and after the retry wait', { timeout }, async (t) => {
  const client = await connect(t, 'remove-from-library-stale', { options: modern });
  for (const workId of [id, 'm_absent', 'm_lost', 's_progress', 'm_retry']) {
    const requestState = await preview(client, workId);
    const result = readResult(await resume(client, workId, requestState), true);
    assert.equal(result.code, 'STALE_LIBRARY_ENTRY');
    assert.match(result.message, /nouvel aperçu.*nouvelle approbation/);
    assert.equal(readResult(await resume(client, workId, requestState), true).code, 'INVALID_CONFIRMATION');
  }
  await verifyFetches(client);
});

test('remove_from_library surfaces Refract errors and blocks invalid and reflected library responses', { timeout }, async (t) => {
  const client = await connect(t, 'remove-from-library-errors', { options: modern });
  for (const [workId, expected] of [
    ['m_scope', { code: 'INSUFFICIENT_SCOPE', request_id: 'remove-from-library/403' }],
    ['m_conflict', { code: 'CONFLICT', request_id: 'remove-from-library/409' }],
    ['m_wrong_status', { code: 'INVALID_RESPONSE' }],
  ]) {
    const requestState = await preview(client, workId);
    assert.deepEqual(readResult(await resume(client, workId, requestState), true), failed(expected));
    assert.equal(readResult(await resume(client, workId, requestState), true).code, 'INVALID_CONFIRMATION');
  }
  const upstreamError = { code: 'SERVER_ERROR', request_id: 'remove-from-library/read-500' };
  assert.deepEqual(readResult(await call(client, { id: 'm_unavailable' }), true), failed(upstreamError));
  for (const workId of ['m_wrong_id', 'm_secret']) {
    assert.deepEqual(readResult(await call(client, { id: workId }), true), failed({ code: 'INVALID_RESPONSE' }));
  }
  const workId = 'm_resume_error';
  const requestState = await preview(client, workId);
  assert.deepEqual(readResult(await resume(client, workId, requestState), true), failed(upstreamError));
  await verifyFetches(client);
});

test('remove_from_library expires an approval after ten minutes', { timeout }, async (t) => {
  const client = await connect(t, 'remove-from-library-expiry', { options: modern });
  const requestState = await preview(client);
  await verifyFetches(client); // The checkpoint advances the fixture clock by ten minutes.
  assert.equal(readResult(await resume(client, id, requestState), true).code, 'INVALID_CONFIRMATION');
  const fresh = await preview(client);
  assert.deepEqual(readResult(await resume(client, id, fresh)), { data: { id, in_library: false } });
  await verifyFetches(client);
});

test('remove_from_library retains at most 256 pending approvals', { timeout }, async (t) => {
  // This storage-capacity test intentionally issues 257 previews in one minute.
  const client = await connect(t, 'remove-from-library-limit', {
    options: modern, env: { MCP_MAX_TOOL_CALLS_PER_MINUTE: '400', MCP_MAX_CALLS_PER_MINUTE: '400', MCP_REFRACT_REQUESTS_PER_MINUTE: '1000' },
  });
  const oldest = await preview(client);
  const next = await preview(client);
  for (let count = 0; count < 255; count += 1) {
    await preview(client);
  }
  assert.equal(readResult(await resume(client, id, oldest), true).code, 'INVALID_CONFIRMATION');
  assert.deepEqual(readResult(await resume(client, id, next)), { data: { id, in_library: false } });
  await verifyFetches(client);
});
