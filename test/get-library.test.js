import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

function getLibrary(client, args = {}) {
  return client.callTool({ name: "get_library", arguments: args });
}

function libraryData(result) {
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent.data;
}

test("get_library validates its input and handles an empty library over stdio", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "empty");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "get_library");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(tool.inputSchema.required ?? [], []);
  assert.equal(tool.inputSchema.properties.anime.type, "boolean");

  for (const args of [
    { type: "game" },
    { status: "unwatched" },
    { anime: "false" },
    { revisiting: 1 },
    { sort_by: "status" },
    { sort_by: "year", sort_order: "ascending" },
    { sort_order: "desc" },
    { unexpected: true },
  ]) {
    const result = await getLibrary(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    if (args.sort_order === "desc") assert.match(result.content[0].text, /sort_order requiert sort_by/);
  }
  assert.deepEqual(libraryData(await getLibrary(client)), []);
});

test("get_library applies filters to every request and sorts titles across pages after a retry", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "library-filtered");
  const data = libraryData(await getLibrary(client, {
    type: "show", status: "completed", anime: false, revisiting: true, sort_by: "title", sort_order: "desc",
  }));
  assert.deepEqual(data.map(({ ids }) => ids.refract), ["s_z", "s_z2", "s_a", "s_null"]);
  const alpha = data[2];
  assert.deepEqual(alpha.ids, { refract: "s_a", tmdb: 123, imdb: "tt1234567", tvdb: null });
  assert.equal(alpha.original_title, "Original Alpha");
  assert.equal(alpha.rewatch_count, 1);
  assert.deepEqual(alpha.progress, {
    watched_episodes: 1, last_watched: { season: 1, number: 1 }, last_watched_at: null,
  });
  assert.deepEqual(alpha.revisit, {
    run_number: 3, started_at: "2026-10-27T20:41:55Z", start: null, end: null,
    watched_episodes: 0, skipped_episodes: 0, total_episodes: 1,
  });
});

test("get_library preserves API order by default and sorts precise UTC dates", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "library");
  for (const [args, expectedIds] of [
    [{}, ["s_null", "s_z"]],
    [{ sort_by: "year" }, ["s_z", "s_z2", "s_a", "s_null"]],
    [{ sort_by: "added_at" }, ["s_z2", "s_z", "s_a", "s_null"]],
  ]) {
    const data = libraryData(await getLibrary(client, args));
    assert.deepEqual(data.map(({ ids }) => ids.refract), expectedIds);
  }
});

test("get_library returns one explicitly requested page with all filters and opaque cursor metadata", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "library-explicit");
  const result = await getLibrary(client, { type: "show", status: "completed", anime: false, revisiting: true, limit: 17, cursor: "opaque_cursor_1" });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.equal(result.structuredContent.data.length, 1);
  assert.equal(result.structuredContent.data[0].title, "Alpha");
  assert.equal(result.structuredContent.next_cursor, "opaque_cursor_2");
  assert.equal(result.structuredContent.has_more, true);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
});

test("get_library preserves a cursor from an empty explicit page and defaults its limit to 50", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "library-explicit-empty");
  const result = await getLibrary(client, { cursor: "opaque_cursor_2", anime: false, revisiting: false });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(result.structuredContent, { data: [], next_cursor: "opaque_cursor_3", has_more: true });
});

test("get_library rejects invalid explicit pagination and sorting before Refract", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "library");
  for (const args of [{ limit: 0 }, { limit: 201 }, { limit: 1.5 }, { cursor: "" }, { cursor: "bad cursor" }, { limit: 5, sort_by: "title" }, { cursor: "opaque", sort_order: "desc" }]) {
    const result = await getLibrary(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
  }
});

test("get_library returns the Refract problem when a later page fails", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "library-page-error");
  const result = await getLibrary(client, { sort_by: "title" });
  const problem = { code: "INSUFFICIENT_SCOPE", request_id: "library/request-403" };
  assert.equal(result.isError, true);
  assert.deepEqual(JSON.parse(result.content[0].text), failed(problem));
  assert.deepEqual(result.structuredContent, failed(problem));
  assert.ok(!JSON.stringify(result).includes(token));
});
