import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

function call(client, args) {
  return client.callTool({ name: "create_list", arguments: args });
}

function result(value) {
  assert.deepEqual(JSON.parse(value.content[0].text), value.structuredContent);
  assert.ok(!JSON.stringify(value).includes(token));
  return value.structuredContent;
}

const capabilities = { elicitation: { form: {} } };
const approvalKey = "confirm_list_creation_sharing";
const acceptance = { action: "accept", content: { confirm: true } };

test("create_list binds modern stdio approval to every argument and permits one rate-limited write", { timeout: 30000 }, async t => {
  const client = await connect(t, "create-list-modern-stdio", {
    options: { versionNegotiation: { mode: { pin: "2026-07-28" } }, capabilities, inputRequired: { autoFulfill: false } },
  });
  const args = { name: "Liste publique", description: null, visibility: "public" };
  const preview = async (arguments_ = args) => {
    const response = await client.callTool({ name: "create_list", arguments: arguments_ }, { allowInputRequired: true });
    assert.equal(response.resultType, "input_required");
    const { method, params } = response.inputRequests[approvalKey];
    assert.equal(method, "elicitation/create");
    assert.equal(params.mode, "form");
    assert.ok(!params.requestedSchema.required?.includes("confirm"));
    assert.equal(params.requestedSchema.properties.confirm.default, undefined);
    assert.match(params.message, /created empty.*visible to everyone/s);
    assert.ok(!params.message.includes(token));
    return response.requestState;
  };
  const resume = (requestState, arguments_ = args, response = acceptance) => client.callTool({
    name: "create_list", arguments: arguments_, requestState, inputResponses: { [approvalKey]: response },
  });
  const invalid = async promise => assert.equal(result(await promise).code, "INVALID_CONFIRMATION");
  await invalid(resume(undefined));
  const declined = await preview();
  await invalid(resume(declined, args, { action: "decline" }));
  await invalid(resume(declined));
  for (const response of [{ action: "cancel" }, { action: "accept", content: { confirm: false } }, { action: "accept", content: {} }]) {
    await invalid(resume(await preview(), args, response));
  }
  const state = await preview();
  for (const changed of [
    { ...args, name: "Autre" }, { ...args, description: "Autre" },
    { name: args.name, visibility: args.visibility },
    { ...args, visibility: "followers" }, { ...args, visibility: "private" },
    { name: args.name, description: null },
    { ...args, idempotency_key: "12345678-1234-4234-8234-123456789abc" },
  ]) await invalid(resume(state, changed));
  assert.ok(!(await client.callTool({ name: "get_stats", arguments: {} })).isError);
  const responses = await Promise.all([resume(state), resume(state)]);
  assert.equal(responses.filter(response => !response.isError).length, 1);
  assert.equal(result(responses.find(response => !response.isError)).data.visibility, "public");
  await invalid(Promise.resolve(responses.find(response => response.isError)));
  await invalid(resume(state));
  assert.ok(!(await client.callTool({ name: "get_stats", arguments: {} })).isError);
});

test("create_list shows complete escaped metadata and blocks credential or idempotency disclosure", { timeout: 30000 }, async t => {
  const client = await connect(t, "create-list-default", {
    options: { versionNegotiation: { mode: { pin: "2026-07-28" } }, capabilities, inputRequired: { autoFulfill: false } },
  });
  const name = "`<>&\u202e" + "x".repeat(190);
  const description = "`<>&\u2028\u2066\n" + "z".repeat(1980);
  for (const visibility of ["public", "followers"]) {
    const response = await client.callTool({ name: "create_list", arguments: { name, description, visibility } }, { allowInputRequired: true });
    assert.equal(response.resultType, "input_required");
    const message = response.inputRequests[approvalKey].params.message;
    const quoted = [...message.matchAll(/`([^`]*)`/g)].map(match => JSON.parse(match[1]));
    assert.deepEqual(quoted, [name, description]);
    assert.ok(!/[<>&\p{Cf}\p{Zl}\p{Zp}]/u.test(message));
    assert.match(message, visibility === "public" ? /visible to everyone/ : /visible to your followers/);
  }
  const idempotency_key = "12345678-1234-4234-8234-123456789abc";
  for (const secret of [token, idempotency_key, idempotency_key.toUpperCase()]) {
    for (const field of ["name", "description"]) {
      const response = await call(client, { name: "Liste", [field]: `préfixe ${secret} suffixe`, visibility: "public", idempotency_key });
      assert.equal(response.isError, true);
      assert.equal(result(response).code, "INVALID_LIST_METADATA");
      assert.ok(!JSON.stringify(response).includes(secret));
      assert.ok(!JSON.stringify(response).includes(idempotency_key));
    }
  }
});

test("create_list legacy stdio requests a form for sharing and accepts explicit private visibility", { timeout: 30000 }, async t => {
  let prompts = 0;
  const client = await connect(t, "create-list-private", {
    options: { capabilities },
    onElicit({ params }) {
      prompts++;
      assert.match(params.message, /visible to your followers/);
      return { action: "decline" };
    },
  });
  assert.equal(result(await call(client, { name: "Liste", visibility: "followers" })).code, "INVALID_CONFIRMATION");
  assert.equal(prompts, 1);
  assert.equal(result(await call(client, { name: "Liste", visibility: "private" })).data.visibility, "private");
  assert.equal(prompts, 1);
});

test("create_list refuses sharing without a stdio form capability", { timeout: 30000 }, async t => {
  const client = await connect(t, "create-list-default");
  const response = await call(client, { name: "Liste", visibility: "public" });
  assert.equal(response.isError, true);
  assert.match(response.content[0].text, /did not declare the required capability/);
  assert.equal(result(await call(client, { name: "Liste privée" })).data.visibility, "private");
});

test("create_list exposes a strict schema and validates inputs", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "create-list-default");
  const tool = (await client.listTools()).tools.find(({ name }) => name === "create_list");
  assert.ok(tool);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required, ["name"]);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["description", "idempotency_key", "name", "visibility"]);
  assert.equal(tool.inputSchema.properties.name.maxLength, 200);
  for (const args of [
    {}, { name: "" }, { name: "a".repeat(201) }, { name: null },
    { name: "x", description: "a".repeat(2001) }, { name: "x", visibility: null },
    { name: "x", idempotency_key: "bad" }, { name: "x", extra: true },
  ]) {
    const response = await call(client, args);
    assert.equal(response.isError, true, JSON.stringify(args));
    assert.match(response.content[0].text, /invalid arguments|validation error/i);
  }
  const response = await call(client, { name: "😀".repeat(200), description: null });
  assert.ok(!response.isError, response.content[0]?.text);
  assert.equal(result(response).data.name, "😀".repeat(200));
});

test("create_list returns the complete list with API private default", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "create-list-default");
  const response = await call(client, { name: "Ma liste" });
  assert.ok(!response.isError, response.content[0]?.text);
  assert.deepEqual(result(response), {
    data: {
      id: "list_new", name: "Ma liste", description: null, visibility: "private", is_smart: false,
      item_count: 0, url: null, created_at: "2026-10-27T20:41:55.120Z", updated_at: "2026-10-27T20:41:55.120Z",
    },
  });
});

test("create_list retries with the same body and key", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "create-list-retry");
  const key = "12345678-1234-4234-8234-123456789abc";
  const response = await call(client, { name: "Liste", idempotency_key: key });
  assert.ok(!response.isError, response.content[0]?.text);
  assert.ok(!JSON.stringify(response).includes(key));
  result(response);
});

for (const [scenario, expected] of [
  ["create-list-error", { code: "CONFLICT", request_id: "create/409", detail: "duplicate_list_name" }],
  ["create-list-invalid", { code: "INVALID_RESPONSE", uncertain: true }],
  ["create-list-wrong-status", { code: "INVALID_RESPONSE", uncertain: true }],
]) {
  test(`create_list handles ${scenario}`, { timeout: 30000 }, async (t) => {
    const client = await connect(t, scenario);
    const response = await call(client, { name: "Liste" });
    assert.equal(response.isError, true);
    assert.deepEqual(result(response), failed(expected));
  });
}
