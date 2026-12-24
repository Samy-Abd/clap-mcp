import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

function getLibraryEntry(client, args) {
  return client.callTool({ name: "get_library_entry", arguments: args });
}

function readResult(result) {
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

test("get_library_entry discovers and validates its Refract ID input over stdio", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "library-entry");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "get_library_entry");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(tool.inputSchema.required, ["id"]);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.equal(tool.inputSchema.properties.id.type, "string");

  for (const args of [{}, { id: "" }, { id: "../s_a" }, { id: "a".repeat(65) }, { id: "s_a", extra: true }]) {
    const result = await getLibraryEntry(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /validation error/i);
    assert.ok(!JSON.stringify(result).includes(token));
  }
});

test("get_library_entry keeps anime progress and finds the rating on a retried page", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "library-entry");
  const result = await getLibraryEntry(client, { id: "s_a" });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(readResult(result), {
    data: {
      ids: { refract: "s_a", tmdb: 456, imdb: null, tvdb: null },
      type: "show",
      is_anime: true,
      title: "Un Été Magique",
      original_title: "A Magical Summer",
      year: 2022,
      status: "in_progress",
      rewatch_count: 2,
      added_at: "2026-10-27T20:41:55.120Z",
      updated_at: "2026-10-27T20:41:55.120Z",
      progress: {
        watched_episodes: 2, last_watched: { season: 1, number: 2 }, last_watched_at: "2026-10-27T20:41:55.120Z",
      },
      revisit: {
        run_number: 3, started_at: "2026-10-27T20:41:55Z", start: null, end: null,
        watched_episodes: 0, skipped_episodes: 0, total_episodes: 1,
      },
      rating: 9,
    },
  });
});

test("get_library_entry skips ratings for an absent entry and returns null for an unrated movie", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "library-entry");
  const missing = await getLibraryEntry(client, { id: "m_missing" });
  assert.equal(missing.isError, true);
  assert.deepEqual(readResult(missing), failed({ code: "NOT_FOUND", request_id: "entry/request-404" }));

  const unrated = await getLibraryEntry(client, { id: "m_unrated" });
  assert.ok(!unrated.isError, unrated.content[0]?.text);
  const { data } = readResult(unrated);
  assert.equal(data.ids.refract, "m_unrated");
  assert.equal(data.type, "movie");
  assert.equal(data.rating, null);
});

test("get_library_entry returns ratings errors without partial library data", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "library-entry");
  const denied = await getLibraryEntry(client, { id: "m_denied" });
  assert.equal(denied.isError, true);
  assert.deepEqual(readResult(denied), failed({ code: "INSUFFICIENT_SCOPE", request_id: "ratings/request-403" }));

  const malformed = await getLibraryEntry(client, { id: "s_malformed_rating" });
  assert.equal(malformed.isError, true);
  assert.deepEqual(readResult(malformed), failed({ code: "INVALID_RESPONSE" }));
});
