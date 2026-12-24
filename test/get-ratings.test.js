import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

const updatedAt = "2026-10-27T20:41:55.120Z";
const episode = {
  target: "episode",
  value: 10,
  work: null,
  episode: { show_tmdb_id: 456, season: 1, number: 2, episode_tmdb_id: null },
  completed_on: { local: "2026-10-25", tz: null },
  rated_at: "2026-10-26T20:41:55.120Z",
  updated_at: updatedAt,
};
const episodeWithoutIds = { ...episode, value: 8, episode: null, completed_on: null };
const wholeWorkFields = { episode: null, completed_on: null, rated_at: updatedAt, updated_at: updatedAt };

function getRatings(client, args = {}) {
  return client.callTool({ name: "get_ratings", arguments: args });
}

function readResult(result) {
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

test("get_ratings exposes a strict optional target over stdio", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "ratings-empty");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "get_ratings");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ["limit", "cursor", "target"]);
  assert.deepEqual(tool.inputSchema.required ?? [], []);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual([...tool.inputSchema.properties.target.enum].sort(), ["episode", "movie", "show"]);

  for (const args of [{ target: "game" }, { target: null }, { target: "movie", limit: 0 }]) {
    const result = await getRatings(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  const empty = await getRatings(client);
  assert.ok(!empty.isError, empty.content[0]?.text);
  assert.deepEqual(readResult(empty), { data: [] });
});

test("get_ratings returns supported ratings in page order with their complete fields", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "ratings-all");
  const result = await getRatings(client);
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(readResult(result), {
    data: [
      episode,
      {
        ...wholeWorkFields,
        target: "movie",
        value: 7,
        work: {
          ids: { refract: "m_a", tmdb: 123, imdb: null, tvdb: null },
          type: "movie", is_anime: false, title: "L’Été dernier", original_title: null, year: 2022,
        },
      },
      {
        ...wholeWorkFields,
        target: "show",
        value: 9,
        work: {
          ids: { refract: "s_a", tmdb: 456, imdb: null, tvdb: null },
          type: "show", is_anime: true, title: "Un Été Magique", original_title: "A Magical Summer", year: 2022,
        },
      },
      {
        ...wholeWorkFields,
        target: "show",
        value: 1,
        work: {
          ids: { refract: "s_series", tmdb: 654, imdb: null, tvdb: null },
          type: "show", is_anime: false, title: "Série du soir", original_title: null, year: 2022,
        },
      },
      episodeWithoutIds,
    ],
  });
});

test("get_ratings preserves the target and cursor when retrying an empty intermediate page", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "ratings-filtered");
  const result = await getRatings(client, { target: "episode" });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(readResult(result), { data: [episode, episodeWithoutIds] });
});

for (const [scenario, expected] of [
  ["ratings-scope-error", { code: "INSUFFICIENT_SCOPE", request_id: "ratings/request-403" }],
  ["ratings-invalid-value", { code: "INVALID_RESPONSE" }],
]) {
  test(`get_ratings returns ${expected.code} without partial data`, { timeout: 10000 }, async (t) => {
    const client = await connect(t, scenario);
    const result = await getRatings(client);
    assert.equal(result.isError, true);
    assert.deepEqual(readResult(result), failed(expected));
  });
}
