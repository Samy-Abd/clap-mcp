import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";

const empty = { data: [], next_cursor: null, has_more: false };
const timestamp = "2026-10-27T20:41:55.120Z";

function getLists(client, args = {}) {
  return client.callTool({ name: "get_lists", arguments: args });
}

function readResult(result) {
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.equal(JSON.stringify(result).includes(token), false);
  return result.structuredContent;
}

test("get_lists validates its strict optional pagination parameters before calling Refract", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "lists-default");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "get_lists");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["cursor", "limit"]);
  assert.deepEqual(tool.inputSchema.required ?? [], []);
  assert.equal(tool.inputSchema.additionalProperties, false);
  const { limit, cursor } = tool.inputSchema.properties;
  assert.deepEqual([limit.type, limit.minimum, limit.maximum], ["integer", 1, 10000]);
  assert.deepEqual([cursor.type, cursor.minLength, cursor.maxLength], ["string", 1, 512]);

  for (const args of [
    { limit: 0 }, { limit: 10001 }, { limit: 1.5 }, { limit: "2" }, { limit: null },
    { cursor: "" }, { cursor: "A".repeat(513) }, { cursor: "invalid/cursor=" }, { cursor: null },
    { include: "games" },
  ]) {
    const result = await getLists(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  const result = await getLists(client);
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(readResult(result), empty);
});

test("get_lists caps the limit and returns one page at a time with the original cursor", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "lists-pages");
  const limit = 10000;
  const first = await getLists(client, { limit });
  assert.ok(!first.isError, first.content[0]?.text);
  const page = readResult(first);
  assert.deepEqual(page, {
    data: [
      {
        id: "list_weekend", name: "Sélection du week-end", description: "Films à revoir",
        visibility: "public", is_smart: false, item_count: 7,
        url: "https://getrefract.app/list/weekend", created_at: "2026-10-25T18:30:00Z", updated_at: timestamp,
      },
      {
        id: "list_smart", name: "Animes à découvrir", description: null, visibility: "new_visibility",
        is_smart: true, item_count: 0, url: null, created_at: timestamp, updated_at: timestamp,
      },
    ],
    next_cursor: "Ab_-9Q",
    has_more: true,
  });

  const second = await getLists(client, { limit, cursor: page.next_cursor });
  assert.ok(!second.isError, second.content[0]?.text);
  const continuation = readResult(second);
  assert.deepEqual(continuation, { data: [], next_cursor: "q_8-B", has_more: true });

  const last = await getLists(client, { limit, cursor: continuation.next_cursor });
  assert.ok(!last.isError, last.content[0]?.text);
  assert.deepEqual(readResult(last), empty);
});

test("get_lists observes Retry-After and retries with the same query", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "lists-retry");
  const result = await getLists(client, { limit: 1, cursor: "Ab_-9Q" });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(readResult(result), empty);
});

for (const [scenario, args, expected] of [
  ["lists-scope-error", {}, { code: "INSUFFICIENT_SCOPE", request_id: "lists/request-403" }],
  ["lists-cursor-error", { cursor: "expired" }, { code: "INVALID_CURSOR", request_id: "lists/request-400" }],
  ["lists-invalid-page", {}, { code: "INVALID_RESPONSE" }],
  ["lists-invalid-list", {}, { code: "INVALID_RESPONSE" }],
  ["lists-reflected", {}, { code: "INVALID_RESPONSE" }],
]) {
  test(`get_lists sanitizes the MCP error for ${scenario}`, { timeout: 10000 }, async (t) => {
    const client = await connect(t, scenario);
    const result = await getLists(client, args);
    assert.equal(result.isError, true);
    assert.deepEqual(readResult(result), expected);
  });
}
