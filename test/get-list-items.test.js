import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

const id = "list_weekend";
const empty = { data: [], next_cursor: null, has_more: false };

function getListItems(client, args) {
  return client.callTool({ name: "get_list_items", arguments: args });
}

function readResult(result) {
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.equal(JSON.stringify(result).includes(token), false);
  return result.structuredContent;
}

test("get_list_items validates the strict schema before calling Refract and defaults to 50 items", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "list-items-default");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "get_list_items");
  assert.ok(tool);
  assert.match(tool.description, /lists:read/);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(tool.inputSchema.required, ["id"]);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["cursor", "id", "limit"]);
  const { id: listId, limit, cursor } = tool.inputSchema.properties;
  assert.deepEqual([listId.type, listId.minLength, listId.maxLength], ["string", 1, 64]);
  assert.deepEqual([limit.type, limit.minimum, limit.maximum], ["integer", 1, 10000]);
  assert.deepEqual([cursor.type, cursor.minLength, cursor.maxLength], ["string", 1, 512]);

  for (const args of [
    {}, { id: "" }, { id: "A".repeat(65) }, { id: "../list_weekend" }, { id: 1 }, { id: null },
    { id, limit: 0 }, { id, limit: 10001 }, { id, limit: 1.5 }, { id, limit: "2" }, { id, limit: null },
    { id, cursor: "" }, { id, cursor: "A".repeat(513) }, { id, cursor: "invalid/cursor=" }, { id, cursor: null },
    { id, include: "games" },
  ]) {
    const result = await getListItems(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  const result = await getListItems(client, { id });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(readResult(result), empty);
});

test("get_list_items preserves list order, caps the limit and fetches one page per call", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "list-items-pages");
  const limit = 10000;
  const first = await getListItems(client, { id, limit });
  assert.ok(!first.isError, first.content[0]?.text);
  const page = readResult(first);
  assert.deepEqual(page, {
    data: [
      {
        type: "show", is_anime: true, ids: { refract: "s_a", tmdb: 456, imdb: null, tvdb: null },
        title: "Un Été Magique", original_title: "A Magical Summer", year: 2022,
        position: 4, note: null, added_at: "2026-10-27T20:41:55.120Z",
      },
      {
        type: "movie", is_anime: false, ids: { refract: "m_a", tmdb: 123, imdb: "tt1234567", tvdb: null },
        title: "Un autre jour", original_title: "Another Day", year: 2001,
        position: 9, note: "À revoir", added_at: "2026-10-25T18:30:00Z",
      },
    ],
    next_cursor: "Ab_-9Q",
    has_more: true,
  });

  const second = await getListItems(client, { id, limit, cursor: page.next_cursor });
  assert.ok(!second.isError, second.content[0]?.text);
  const continuation = readResult(second);
  assert.deepEqual(continuation, { data: [], next_cursor: "q_8-B", has_more: true });

  const last = await getListItems(client, { id, limit, cursor: continuation.next_cursor });
  assert.ok(!last.isError, last.content[0]?.text);
  assert.deepEqual(readResult(last), empty);
});

test("get_list_items observes Retry-After and retries the same request", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "list-items-retry");
  const result = await getListItems(client, { id, limit: 1, cursor: "Ab_-9Q" });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(readResult(result), empty);
});

for (const [scenario, args, expected] of [
  ["list-items-cursor", { id, cursor: "expired" }, { code: "INVALID_CURSOR", request_id: "list-items/request-400" }],
  ["list-items-scope", { id }, { code: "INSUFFICIENT_SCOPE", request_id: "list-items/request-403" }],
  ["list-items-missing", { id: "list_missing" }, { code: "NOT_FOUND", request_id: "list-items/request-404" }],
  ["list-items-smart", { id: "list_smart" }, { code: "SMART_LIST_UNSUPPORTED", request_id: "list-items/request-422" }],
  ["list-items-invalid-page", { id }, { code: "INVALID_RESPONSE" }],
  ["list-items-invalid-item", { id }, { code: "INVALID_RESPONSE" }],
  ["list-items-reflected", { id }, { code: "INVALID_RESPONSE" }],
]) {
  test(`get_list_items sanitizes the MCP error for ${scenario}`, { timeout: 10000 }, async (t) => {
    const client = await connect(t, scenario);
    const result = await getListItems(client, args);
    assert.equal(result.isError, true);
    assert.deepEqual(readResult(result), failed(expected));
  });
}
