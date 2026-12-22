import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";

const movie = { target: "movie", id: "m_a", value: 7 };
const show = { target: "show", id: "s_a", value: 9, visibility: "followers" };
const episode = { target: "episode", id: "s_a", season: 0, number: 2, value: 8, visibility: "private" };
const timeout = 10000;

function setRating(client, args) {
  return client.callTool({ name: "set_rating", arguments: args });
}

function readResult(result, isError = false) {
  assert.equal(Boolean(result.isError), isError, result.content[0]?.text);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

test("set_rating publishes its strict input schema and rejects invalid arguments before calling Refract",
  { timeout }, async (t) => {
    const client = await connect(t, "set-rating-invalid");
    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === "set_rating");
    assert.ok(tool);
    assert.match(tool.description, /ratings:write/);
    assert.deepEqual(tool.annotations, {
      readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true,
    });
    const { properties, required, additionalProperties } = tool.inputSchema;
    assert.deepEqual(Object.keys(properties).sort(), ["id", "number", "season", "target", "value", "visibility"]);
    assert.deepEqual([...required].sort(), ["id", "target", "value"]);
    assert.equal(additionalProperties, false);
    assert.deepEqual([...properties.target.enum].sort(), ["episode", "movie", "show"]);
    assert.deepEqual([...properties.visibility.enum].sort(), ["followers", "private", "public"]);
    assert.equal(properties.visibility.default, undefined);
    assert.deepEqual([properties.id.minLength, properties.id.maxLength], [1, 64]);
    assert.deepEqual([properties.value.minimum, properties.value.maximum], [1, 10]);
    assert.deepEqual([properties.season.minimum, properties.season.maximum], [0, 10000]);
    assert.deepEqual([properties.number.minimum, properties.number.maximum], [1, 100000]);

    for (const args of [
      {},
      { ...movie, target: "game" },
      { ...show, target: "season" },
      { ...movie, id: "m/a" },
      { ...movie, id: "m".repeat(65) },
      { ...movie, value: 0 },
      { ...movie, value: 11 },
      { ...movie, value: 7.5 },
      { ...movie, value: "7" },
      { ...movie, visibility: "friends" },
      { ...movie, visibility: null },
      { ...movie, idempotency_key: "unexpected" },
      { ...episode, season: undefined },
      { ...episode, number: undefined },
      { ...episode, season: -1 },
      { ...episode, season: 10001 },
      { ...episode, number: 0 },
      { ...episode, number: 100001 },
      { ...episode, number: 2.5 },
      { ...show, season: 0 },
      { ...movie, number: 2 },
    ]) {
      const result = await setRating(client, args);
      assert.equal(result.isError, true, JSON.stringify(args));
      assert.match(result.content[0].text, /invalid arguments|validation error/i, JSON.stringify(args));
    }
  });

test("set_rating creates and updates film, anime and special episode ratings through stdio, retrying a rate-limited write",
  { timeout }, async (t) => {
    const client = await connect(t, "set-rating");
    const createdMovie = readResult(await setRating(client, movie)).data;
    assert.deepEqual(
      [createdMovie.target, createdMovie.work.ids.refract, createdMovie.value, createdMovie.episode, createdMovie.completed_on],
      ["movie", "m_a", 7, null, null],
    );
    const updatedMovie = readResult(await setRating(client, { ...movie, value: 10, visibility: "public" })).data;
    assert.deepEqual(updatedMovie, { ...createdMovie, value: 10 });

    const createdShow = readResult(await setRating(client, show)).data;
    assert.deepEqual(
      [createdShow.target, createdShow.work.ids.refract, createdShow.work.is_anime, createdShow.value, createdShow.episode],
      ["show", "s_a", true, 9, null],
    );
    const updatedShow = readResult(await setRating(client, { target: "show", id: "s_a", value: 1 })).data;
    assert.deepEqual(updatedShow, { ...createdShow, value: 1 });

    const createdEpisode = readResult(await setRating(client, episode)).data;
    assert.deepEqual(
      [createdEpisode.target, createdEpisode.work, createdEpisode.value, createdEpisode.episode, createdEpisode.completed_on],
      ["episode", null, 8, { show_tmdb_id: 456, season: 0, number: 2, episode_tmdb_id: null }, null],
    );
    const updatedEpisode = readResult(await setRating(client, { ...episode, value: 10, visibility: undefined })).data;
    assert.deepEqual(updatedEpisode, { ...createdEpisode, value: 10 });
  });

test("set_rating forwards Refract problem codes, request IDs and retry delays and rejects inconsistent ratings",
  { timeout }, async (t) => {
    const client = await connect(t, "set-rating-errors");
    for (const [args, expected] of [
      [{ ...movie, id: "m_conflict" }, { code: "CONFLICT", request_id: "set-rating/request-409" }],
      [{ ...movie, id: "m_denied" }, { code: "INSUFFICIENT_SCOPE", request_id: "set-rating/request-403" }],
      [{ ...movie, id: "m_rate_limit" }, {
        code: "RATE_LIMITED", request_id: "set-rating/request-429", retry_after_seconds: 120,
      }],
      [movie, { code: "INVALID_RESPONSE" }],
      [{ ...movie, id: "m_bad_value" }, { code: "INVALID_RESPONSE" }],
      [{ ...movie, id: "m_incomplete" }, { code: "INVALID_RESPONSE" }],
      [{ ...episode, value: 7, visibility: undefined }, { code: "INVALID_RESPONSE" }],
    ]) {
      assert.deepEqual(readResult(await setRating(client, args), true), expected, JSON.stringify(args));
    }
  });
