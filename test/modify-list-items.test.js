import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

const target = { id: "list_weekend", item_id: "m_a" };
const add = { ...target, action: "add" };
const remove = { ...target, action: "remove" };
const key = "confirm_list_item_change";
const formCapabilities = { elicitation: { form: {} } };
const manualApproval = {
  versionNegotiation: { mode: { pin: "2026-07-28" } },
  capabilities: formCapabilities,
  inputRequired: { autoFulfill: false },
};
const acceptance = { action: "accept", content: { confirm: true } };
const call = (client, args, retry, options) => client.callTool({ name: "modify_list_items", arguments: args, ...retry }, options);

async function preview(client, args, message) {
  const result = await call(client, args, undefined, { allowInputRequired: true });
  assert.equal(result.resultType, "input_required", JSON.stringify(result));
  assert.match(result.requestState, /^[a-f0-9-]{36}$/);
  assert.deepEqual(Object.keys(result.inputRequests), [key]);
  const { method, params } = result.inputRequests[key];
  assert.equal(method, "elicitation/create");
  assert.equal(params.mode, "form");
  assert.match(params.message, message);
  assert.ok(!params.requestedSchema.required?.includes("confirm"));
  assert.equal(params.requestedSchema.properties.confirm.type, "boolean");
  assert.equal(params.requestedSchema.properties.confirm.default, undefined);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.requestState;
}

const resume = (client, args, requestState, response = acceptance) => call(client, args, {
  requestState, inputResponses: { [key]: response },
});

function read(result, error = false) {
  assert.equal(Boolean(result.isError), error, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}
const checkpoint = async (client) => read(await client.callTool({ name: "get_stats", arguments: {} }));

test("modify_list_items exposes strict schema and validates before API access", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-validation");
  const tool = (await client.listTools()).tools.find(({ name }) => name === "modify_list_items");
  assert.match(tool.description, /lists:write/);
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required, ["id", "item_id", "action"]);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["action", "id", "item_id"]);
  for (const name of ["id", "item_id"]) {
    const prop = tool.inputSchema.properties[name];
    assert.deepEqual([prop.type, prop.minLength, prop.maxLength, prop.pattern], ["string", 1, 64, "^[A-Za-z0-9_-]{1,64}$"]);
  }
  assert.deepEqual(tool.inputSchema.properties.action.enum, ["add", "remove"]);
  for (const args of [{}, { ...target }, ...["", "../id", "é", "A".repeat(65), 1, null].flatMap((value) => [
    { ...target, id: value, action: "add" }, { ...target, item_id: value, action: "add" },
  ]), { ...target, action: "edit" }, { ...target, action: "add", extra: true },
  { ...target, action: "add", confirm: true }, { ...target, action: "add", confirmation_id: "x" },
  { ...remove, confirm: true }, { ...remove, confirm: false }, { ...remove, confirmation_id: "x" }]) {
    const result = await call(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  await checkpoint(client);
});

test("modify_list_items accepts PUT 201 and 200 and retries the same bodyless request after 429", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-add");
  for (let i = 0; i < 2; i++) {
    const { data } = read(await call(client, { ...target, action: "add" }));
    assert.deepEqual(data, { type: "movie", is_anime: false, ids: { refract: "m_a", tmdb: 123, imdb: null, tvdb: null }, title: "Un autre jour", original_title: null, year: 2001, position: 9, note: null, added_at: "2026-10-27T20:41:55.120Z" });
  }
  await checkpoint(client);
});

test("modify_list_items checks only a current approval for the same action, list and item before DELETE", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-remove", { options: manualApproval });
  const message = /"Le Film".*m_a.*list_weekend.*position/;
  const invalid = async (result) => assert.equal(read(await result, true).code, "INVALID_CONFIRMATION");
  await invalid(resume(client, remove, undefined));
  await invalid(resume(client, remove, "wrong"));
  const expired = await preview(client, remove, message);
  await checkpoint(client);
  await invalid(resume(client, remove, expired));
  for (const response of [
    { action: "decline" }, { action: "cancel" }, { action: "accept", content: { confirm: false } },
    { action: "accept", content: { confirm: true, extra: true } },
  ]) {
    const state = await preview(client, remove, message);
    await invalid(resume(client, remove, state, response));
    await invalid(resume(client, remove, state));
  }
  const state = await preview(client, remove, message);
  await invalid(resume(client, { ...remove, id: "other" }, state));
  await invalid(resume(client, { ...remove, item_id: "other" }, state));
  await invalid(resume(client, add, state));
  await checkpoint(client);
  const outcomes = await Promise.all([resume(client, remove, state), resume(client, remove, state)]);
  const expected = { data: { ...target, in_list: false } };
  const successes = outcomes.filter((outcome) => !outcome.isError);
  const failures = outcomes.filter((outcome) => outcome.isError);
  assert.equal(successes.length, 1);
  assert.deepEqual(read(successes[0]), expected);
  assert.equal(failures.length, 1);
  assert.equal(read(failures[0], true).code, "INVALID_CONFIRMATION");
  await invalid(resume(client, remove, state));
  const next = await preview(client, remove, message);
  assert.deepEqual(read(await resume(client, remove, next)), expected);
  await checkpoint(client);
});

test("modify_list_items supports the legacy stdio elicitation form", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-legacy-stdio", {
    options: { capabilities: formCapabilities },
    onElicit({ params }) {
      assert.match(params.message, /"Le Film".*m_a.*"Week-end".*list_weekend.*position/);
      return acceptance;
    },
  });
  assert.deepEqual(read(await call(client, remove)), { data: { ...target, in_list: false } });
  await checkpoint(client);
});

for (const [scenario, message] of [
  ["public", /m_a.*list_weekend.*liste est publique.*abonnés ou du public/],
  ["followers", /m_a.*list_weekend.*liste est visible des abonnés.*abonnés ou du public/],
  ["unknown", /m_a.*list_weekend.*visibilité de la liste reste indéterminée/],
  ["cycle", /m_a.*list_weekend.*visibilité de la liste reste indéterminée/],
  ["bounded", /m_a.*list_weekend.*visibilité de la liste reste indéterminée/],
  ["invalid-page", /m_a.*list_weekend.*visibilité de la liste reste indéterminée/],
]) {
  test(`modify_list_items requires approval for an addition with ${scenario} visibility lookup`, { timeout: 10000 }, async (t) => {
    const client = await connect(t, `modify-items-${scenario}`, { options: manualApproval });
    const state = await preview(client, add, message);
    assert.equal(read(await resume(client, remove, state), true).code, "INVALID_CONFIRMATION");
    assert.equal(read(await resume(client, add, state)).data.ids.refract, target.item_id);
    assert.equal(read(await resume(client, add, state), true).code, "INVALID_CONFIRMATION");
    await checkpoint(client);
  });
}

test("modify_list_items returns listing errors without attempting PUT", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-visibility-error");
  assert.deepEqual(read(await call(client, add), true), failed({ code: "INSUFFICIENT_SCOPE", request_id: "modify/list-403" }));
  await checkpoint(client);
});

test("modify_list_items checks visibility again before retrying an unapproved private PUT", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-visibility-changed", { options: manualApproval });
  assert.deepEqual(read(await call(client, add), true), failed({ code: "RATE_LIMITED", request_id: "modify/429", retry_after_seconds: 0 }));
  const state = await preview(client, add, /liste est publique/);
  assert.equal(read(await resume(client, add, state)).data.ids.refract, target.item_id);
  await checkpoint(client);
});

test("modify_list_items returns safe conflict details and smart-list errors", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-errors");
  for (const [item_id, expected] of [
    ["m_conflict", { code: "CONFLICT", request_id: "modify/409", detail: "ITEM_ALREADY_IN_LIST" }],
    ["m_unsafe", { code: "CONFLICT", request_id: "modify/409" }],
    ["m_smart", { code: "SMART_LIST_UNSUPPORTED", request_id: "modify/422" }],
    ["m_invalid", { code: "INVALID_RESPONSE" }],
  ]) assert.deepEqual(read(await call(client, { ...target, item_id, action: "add" }), true), failed(expected));
  await checkpoint(client);
});
