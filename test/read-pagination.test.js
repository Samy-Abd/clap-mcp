import assert from "node:assert/strict";
import { test } from "node:test";
import { connect } from "./fixtures/stdio-client.js";

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result.structuredContent;
}

test("pagination MCP conserve les filtres et les curseurs, y compris les pages vides", async t => {
  const client = await connect(t, "read-pages");
  assert.deepEqual(await call(client, "get_library", {}), { data: [], next_cursor: "next", has_more: true });
  for (const [name, filters] of [["get_ratings", { target: "movie" }], ["get_watchlist", { type: "show", anime: false }], ["get_up_next", {}]]) {
    const first = await call(client, name, { ...filters, limit: 2 });
    assert.equal(first.data.length, 1);
    assert.equal(first.next_cursor, "next");
    assert.equal(first.has_more, true);
    assert.deepEqual(await call(client, name, { ...filters, limit: 2, cursor: first.next_cursor }), { data: [], next_cursor: null, has_more: false });
  }
  const filters = { limit: 2, from: "2026-10-26" };
  const first = await call(client, "get_history", filters);
  assert.deepEqual(first, { data: [], next_cursor: "m_movie_next", has_more: true });
  const second = await call(client, "get_history", { ...filters, cursor: first.next_cursor });
  assert.equal(second.data[0].id, "play_rewatch");
  assert.equal(second.next_cursor, "e_");
  const third = await call(client, "get_history", { ...filters, cursor: second.next_cursor });
  assert.equal(third.data[0].type, "episode_watch");
  assert.equal(third.next_cursor, null);
  assert.equal(third.has_more, false);
  for (const [name, args] of [["get_history", { cursor: "bad" }], ["get_ratings", { limit: 201 }], ["get_watchlist", { cursor: "bad cursor" }], ["get_up_next", { limit: 51 }]]) {
    assert.equal((await client.callTool({ name, arguments: args })).isError, true);
  }
});
