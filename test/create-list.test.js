import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";

function call(client, args) {
  return client.callTool({ name: "create_list", arguments: args });
}

function result(value) {
  assert.deepEqual(JSON.parse(value.content[0].text), value.structuredContent);
  assert.ok(!JSON.stringify(value).includes(token));
  return value.structuredContent;
}

test("create_list exposes a strict schema and validates inputs", { timeout: 10000 }, async (t) => {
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

test("create_list returns the complete list with API private default", { timeout: 10000 }, async (t) => {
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

test("create_list retries with the same body and key", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "create-list-retry");
  const key = "12345678-1234-4234-8234-123456789abc";
  const response = await call(client, { name: "Liste", idempotency_key: key });
  assert.ok(!response.isError, response.content[0]?.text);
  assert.ok(!JSON.stringify(response).includes(key));
  result(response);
});

for (const [scenario, expected] of [
  ["create-list-error", { code: "CONFLICT", request_id: "create/409", detail: "duplicate_list_name" }],
  ["create-list-invalid", { code: "INVALID_RESPONSE" }],
  ["create-list-wrong-status", { code: "INVALID_RESPONSE" }],
]) {
  test(`create_list handles ${scenario}`, { timeout: 10000 }, async (t) => {
    const client = await connect(t, scenario);
    const response = await call(client, { name: "Liste" });
    assert.equal(response.isError, true);
    assert.deepEqual(result(response), expected);
  });
}
