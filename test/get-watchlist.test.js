import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

function getWatchlist(client, args = {}) {
  return client.callTool({ name: "get_watchlist", arguments: args });
}

function readResult(result) {
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

test("get_watchlist exposes strict optional filters and accepts an empty call over stdio", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "watchlist-empty");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "get_watchlist");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.destructiveHint, false);
  assert.equal(tool.inputSchema.type, "object");
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["anime", "cursor", "limit", "type"]);
  assert.deepEqual(tool.inputSchema.properties.type.enum, ["movie", "show"]);
  assert.equal(tool.inputSchema.properties.anime.type, "boolean");
  assert.deepEqual(tool.inputSchema.required ?? [], []);
  assert.equal(tool.inputSchema.additionalProperties, false);

  for (const args of [{ type: "game" }, { anime: "false" }, { cursor: "invalid cursor" }]) {
    const invalid = await getWatchlist(client, args);
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /invalid arguments|validation error/i);
  }

  const empty = await getWatchlist(client);
  assert.ok(!empty.isError, empty.content[0]?.text);
  assert.deepEqual(readResult(empty), { data: [] });
});

test("get_watchlist retries the filtered cursor and preserves planned series in upstream order", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "watchlist-paginated");
  const result = await getWatchlist(client, { type: "show", anime: false });
  assert.ok(!result.isError, result.content[0]?.text);
  const first = {
    ids: { refract: "s_series", tmdb: 654, imdb: null, tvdb: null },
    type: "show", is_anime: false, title: "Série du soir", original_title: null, year: 2022,
    status: "planned", rewatch_count: 0, progress: null, revisit: null,
    added_at: "2026-10-27T20:41:55.120Z", updated_at: "2026-10-27T20:41:55.120Z",
  };
  assert.deepEqual(readResult(result), {
    data: [
      first,
      {
        ...first,
        ids: { refract: "s_later", tmdb: 591, imdb: null, tvdb: null },
        title: "Chroniques du matin",
        updated_at: "2026-10-28T20:41:55.120Z",
      },
    ],
  });
});

test("get_watchlist accepts an anime filter by itself", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "watchlist-anime");
  const result = await getWatchlist(client, { anime: true });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(readResult(result).data.map(({ ids, type, status, is_anime }) => [
    ids.refract, type, status, is_anime,
  ]), [["s_a", "show", "planned", true]]);
});

for (const [label, scenario, expected] of [
  ["a missing scope", "watchlist-scope-error", { code: "INSUFFICIENT_SCOPE", request_id: "watchlist/request-403" }],
  ["an oversized page", "watchlist-too-many-items", { code: "INVALID_RESPONSE" }],
  ["a reflected token", "watchlist-reflected-token", { code: "INVALID_RESPONSE" }],
]) {
  test(`get_watchlist reports ${label} on a later page without partial data`, { timeout: 10000 }, async (t) => {
    const client = await connect(t, scenario);
    const result = await getWatchlist(client);
    assert.equal(result.isError, true);
    assert.deepEqual(readResult(result), failed(expected));
  });
}
