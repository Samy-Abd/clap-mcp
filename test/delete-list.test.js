import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect, token } from './fixtures/stdio-client.js';
import { failed } from './fixtures/error-body.js';

const key = 'confirm_list_deletion';
const capabilities = { elicitation: { form: {} } };
const acceptance = { action: 'accept', content: { confirm: true } };
const modern = {
  versionNegotiation: { mode: { pin: '2026-07-28' } },
  capabilities,
  inputRequired: { autoFulfill: false },
};
const timeout = 10000;

function call(client, args, continuation, options) {
  return client.callTool({ name: 'delete_list', arguments: args, ...continuation }, options);
}

function read(result, error = false) {
  assert.equal(Boolean(result.isError), error, result.content[0]?.text);
  assert.equal(result.content.length, 1);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

function assertForm(params, id) {
  assert.equal(params.mode, 'form');
  assert.match(params.message, /^(Liste :|Nom de liste non vérifié)/);
  assert.ok(params.message.includes(`ID ${id}. `), params.message);
  assert.match(params.message, /toutes ses entrées seront supprimées.*Confirmez-vous/);
  assert.ok(!params.requestedSchema.required?.includes("confirm"));
  assert.equal(params.requestedSchema.properties.confirm.type, 'boolean');
  assert.equal(params.requestedSchema.properties.confirm.default, undefined);
  assert.ok(!JSON.stringify(params).includes(token));
}

async function preview(client, id) {
  const result = await call(client, { id }, undefined, { allowInputRequired: true });
  assert.equal(result.resultType, 'input_required');
  assert.match(result.requestState, /^[a-f0-9-]{36}$/);
  assert.deepEqual(Object.keys(result.inputRequests), [key]);
  const { method, params } = result.inputRequests[key];
  assert.equal(method, 'elicitation/create');
  assertForm(params, id);
  return { requestState: result.requestState, message: params.message };
}

function resume(client, id, requestState, response = acceptance) {
  return call(client, { id }, { requestState, inputResponses: { [key]: response } });
}

async function checkpoint(client) {
  read(await client.callTool({ name: 'get_stats', arguments: {} }));
}

test('delete_list validates IDs and requires an elicitation-capable stdio client', { timeout }, async (t) => {
  const client = await connect(t, 'delete-list-validation');
  const tool = (await client.listTools()).tools.find(({ name }) => name === 'delete_list');
  assert.match(tool.description, /lists:write.*formulaire MCP/);
  assert.equal(tool.annotations.destructiveHint, true);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ['id']);

  for (const args of [
    {}, { id: '' }, { id: 'a/b' }, { id: 'a'.repeat(65) },
    { id: 'a', confirm: true }, { id: 'a', confirmation_id: 'old' }, { id: 'a', extra: 1 },
  ]) {
    const result = await call(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  const result = await call(client, { id: 'a'.repeat(64) });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /did not declare the required capability/);
  await checkpoint(client);
});

test('delete_list requires explicit stdio consent, handles empty 204 and preserves Refract errors', { timeout }, async (t) => {
  const prompts = [
    ['list_weekend', /^Liste : "Week-end" \(3 entrée\(s\)\)/, { action: 'decline' }],
    ['retry', /^Liste : "À voir" \(0 entrée\(s\)\)/, acceptance],
    ['absent', undefined, acceptance],
    ['scope', undefined, acceptance],
    ['wrong', undefined, acceptance],
  ];
  const client = await connect(t, 'delete-list-success', {
    options: { capabilities },
    onElicit({ params }) {
      const [id, metadata, response] = prompts.shift();
      assertForm(params, id);
      if (metadata) assert.match(params.message, metadata);
      else assert.match(params.message, /^Nom de liste non vérifié/);
      return response;
    },
  });

  assert.equal(read(await call(client, { id: 'list_weekend' }), true).code, 'INVALID_CONFIRMATION');
  await checkpoint(client);
  for (const id of ['retry', 'absent']) {
    assert.deepEqual(read(await call(client, { id })), { data: { id, deleted: true } });
  }
  assert.deepEqual(read(await call(client, { id: 'scope' }), true), failed({ code: 'INSUFFICIENT_SCOPE', request_id: 'list/request' }));
  assert.deepEqual(read(await call(client, { id: 'wrong' }), true), failed({ code: 'INVALID_RESPONSE' }));
  assert.deepEqual(prompts, []);
  await checkpoint(client);
});

test('delete_list binds approval to the exact list, consumes denials and permits a single concurrent resume', { timeout }, async (t) => {
  const client = await connect(t, 'delete-list-continuations', { options: modern });
  const id = 'list_weekend';

  for (const response of [
    { action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: { confirm: false } },
    { action: 'accept', content: { confirm: true, extra: true } },
  ]) {
    const { requestState } = await preview(client, id);
    assert.equal(read(await resume(client, id, requestState, response), true).code, 'INVALID_CONFIRMATION');
    assert.equal(read(await resume(client, id, requestState), true).code, 'INVALID_CONFIRMATION');
  }

  const { requestState } = await preview(client, id);
  assert.equal(read(await resume(client, 'other', requestState), true).code, 'INVALID_CONFIRMATION');
  await checkpoint(client);
  const results = await Promise.all([resume(client, id, requestState), resume(client, id, requestState)]);
  assert.deepEqual(read(results.find(({ isError }) => !isError)), { data: { id, deleted: true } });
  assert.equal(read(results.find(({ isError }) => isError), true).code, 'INVALID_CONFIRMATION');
  assert.equal(read(await resume(client, id, requestState), true).code, 'INVALID_CONFIRMATION');
  await checkpoint(client);
});

test('delete_list previews only bounded, validated metadata for the exact ID', { timeout }, async (t) => {
  const client = await connect(t, 'delete-list-metadata', { options: modern });
  const named = await preview(client, 'list_weekend');
  assert.ok(named.message.includes(`Liste : "Week-end Suite ${'a'.repeat(105)}…" (3 entrée(s))`), named.message);
  assert.doesNotMatch(named.message, /[\p{Cc}\p{Cf}]|Autre/u);

  for (const id of ['five_pages', 'duplicate', 'malformed', 'cycle', 'unavailable', 'secret']) {
    const { message } = await preview(client, id);
    assert.match(message, id === 'unavailable' ? /^Nom de liste non vérifié \(le jeton n’a pas le scope lists:read\)/ : /^Nom de liste non vérifié/);
  }
  await checkpoint(client);
});

test('delete_list propagates MCP cancellation to metadata discovery', { timeout }, async (t) => {
  const client = await connect(t, 'delete-list-cancellation', {
    options: { capabilities },
    onElicit() { assert.fail('Unexpected form after cancellation'); },
  });
  const controller = new AbortController();
  const cancelled = assert.rejects(call(client, { id: 'list_weekend' }, undefined, { signal: controller.signal }), /cancelled/i);
  await checkpoint(client);
  controller.abort(new Error('Cancelled test request'));
  await cancelled;
  await checkpoint(client);
});
