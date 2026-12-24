import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

const call = (client, args = {}) => client.callTool({ name: "get_changes", arguments: args });
function read(result, error = false) {
  assert.equal(Boolean(result.isError), error, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

test("get_changes discovers a strict schema and rejects invalid arguments before fetching head", async (t) => {
  const client = await connect(t, "changes-head");
  const tool = (await client.listTools()).tools.find(({ name }) => name === "get_changes");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.destructiveHint, false);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["cursor", "limit"]);
  assert.equal(tool.inputSchema.properties.limit.minimum, 1);
  assert.equal(tool.inputSchema.properties.limit.maximum, 10000);
  for (const args of [{ limit: 1 }, { extra: true }, { cursor: "" }, { cursor: "a=" },
    { cursor: "a b" }, { cursor: "a".repeat(201) }, { cursor: 1 },
    ...[0, 10001, 1.5, "1"].map((limit) => ({ cursor: "head", limit }))]) {
    const result = await call(client, args);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  assert.deepEqual(read(await call(client)), { cursor: "head" });
});

test("get_changes preserves video events and caller-driven empty-page cursors", async (t) => {
  const client = await connect(t, "changes-pages");
  const first = read(await call(client, { cursor: "head" }));
  assert.deepEqual(first.data.map(({ type, action }) => [type, action]), [
    ["library_item", "upsert"], ["episode_watch", "delete"], ["movie_play", "upsert"],
    ["show_rewatch", "delete"], ["rating", "upsert"],
  ]);
  assert.equal(first.data[0].item.is_anime, true);
  assert.equal(first.data[1].item, null);
  assert.equal(first.data[2].play_id, first.data[2].item.id);
  assert.equal(first.next_cursor, "empty");
  assert.equal(first.has_more, true);
  assert.deepEqual(read(await call(client, { cursor: first.next_cursor, limit: 10000 })), {
    data: [], next_cursor: "terminal", has_more: true,
  });
  assert.deepEqual(read(await call(client, { cursor: "terminal", limit: 1 })), {
    data: [], next_cursor: "caught_up", has_more: false,
  });
});

test("get_changes retries the same page after Retry-After", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "changes-retry");
  assert.deepEqual(read(await call(client, { cursor: "retry", limit: 2 })), {
    data: [], next_cursor: "retried", has_more: false,
  });
});

test("get_changes signals a full sync without starting it automatically", async (t) => {
  const client = await connect(t, "changes-reset");
  assert.deepEqual(read(await call(client, { cursor: "expired" }), true), failed({
    code: "SYNC_RESET_REQUIRED", request_id: "changes/request-410", full_sync_required: true,
  }));
});

for (const scenario of ["changes-invalid", "changes-reflected"]) {
  test(`get_changes reports INVALID_RESPONSE for ${scenario}`, async (t) => {
    const client = await connect(t, scenario);
    assert.deepEqual(read(await call(client, { cursor: "expired" }), true), failed({ code: "INVALID_RESPONSE" }));
  });
}
