import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

const movie = { target: "movie", id: "m_a", value: 7, visibility: "private" };
const show = { target: "show", id: "s_a", value: 9, visibility: "followers" };
const episode = { target: "episode", id: "s_a", season: 0, number: 2, value: 8, visibility: "private" };
const timeout = 10000;

const capabilities = { elicitation: { form: {} } };

function setRating(client, args, continuation, options) {
  return client.callTool({ name: "set_rating", arguments: args, ...continuation }, options);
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
      readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true,
    });
    const { properties, required, additionalProperties } = tool.inputSchema;
    assert.deepEqual(Object.keys(properties).sort(), ["id", "number", "season", "target", "value", "visibility"]);
    assert.deepEqual([...required].sort(), ["id", "target", "value", "visibility"]);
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
      { ...movie, visibility: undefined },
      { ...movie, visibility: "friends" },
      { ...movie, visibility: null },
      { ...movie, visibility: "public", confirm: true },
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
    const prompts = [];
    const client = await connect(t, "set-rating", {
      options: { capabilities },
      onElicit({ params }) {
        assert.equal(params.mode, "form");
        assert.ok(!params.requestedSchema.required?.includes("confirm"));
        prompts.push(params.message);
        return { action: "accept", content: { confirm: true } };
      },
    });
    const createdMovie = readResult(await setRating(client, movie)).data;
    assert.deepEqual(
      [createdMovie.target, createdMovie.work.ids.refract, createdMovie.value, createdMovie.episode, createdMovie.completed_on],
      ["movie", "m_a", 7, null, null],
    );
    assert.equal(prompts.length, 0);
    const updatedMovie = readResult(await setRating(client, { ...movie, value: 10, visibility: "public" })).data;
    assert.deepEqual(updatedMovie, { ...createdMovie, value: 10 });

    const createdShow = readResult(await setRating(client, show)).data;
    assert.deepEqual(
      [createdShow.target, createdShow.work.ids.refract, createdShow.work.is_anime, createdShow.value, createdShow.episode],
      ["show", "s_a", true, 9, null],
    );
    const updatedShow = readResult(await setRating(client, { ...show, value: 1, visibility: "private" })).data;
    assert.deepEqual(updatedShow, { ...createdShow, value: 1 });

    const createdEpisode = readResult(await setRating(client, episode)).data;
    assert.deepEqual(
      [createdEpisode.target, createdEpisode.work, createdEpisode.value, createdEpisode.episode, createdEpisode.completed_on],
      ["episode", null, 8, { show_tmdb_id: 456, season: 0, number: 2, episode_tmdb_id: null }, null],
    );
    const updatedEpisode = readResult(await setRating(client, { ...episode, value: 10 })).data;
    assert.deepEqual(updatedEpisode, { ...createdEpisode, value: 10 });
    assert.equal(prompts.length, 2);
    assert.match(prompts[0], /"Le Film".*ID m_a\. Pour ce film.*10\/10.*publique \(visible par tous\).*valeur et sa visibilité seront remplacées/);
    assert.match(prompts[1], /"Le Film".*ID s_a\. Pour cette série ou cet anime.*9\/10.*visible par vos abonnés.*valeur et sa visibilité seront remplacées/);
  });

test("set_rating forwards Refract problem codes, request IDs and retry delays and rejects inconsistent ratings",
  { timeout }, async (t) => {
    const client = await connect(t, "set-rating-errors");
    for (const [args, expected] of [
      [{ ...movie, id: "m_conflict" }, { code: "CONFLICT", request_id: "set-rating/request-409" }],
      [{ ...movie, id: "m_denied" }, { code: "INSUFFICIENT_SCOPE", request_id: "set-rating/request-403" }],
      [movie, { code: "INVALID_RESPONSE" }],
      [{ ...movie, id: "m_bad_value" }, { code: "INVALID_RESPONSE" }],
      [{ ...movie, id: "m_incomplete" }, { code: "INVALID_RESPONSE" }],
      [{ ...episode, value: 7 }, { code: "INVALID_RESPONSE" }],
      [{ ...movie, id: "m_rate_limit" }, {
        code: "RATE_LIMITED", request_id: "set-rating/request-429", retry_after_seconds: 120,
      }],
    ]) {
      assert.deepEqual(readResult(await setRating(client, args), true), failed(expected), JSON.stringify(args));
    }
  });

test("set_rating rejects sharing on legacy stdio without form capability and still accepts a private rating",
  { timeout }, async (t) => {
    const client = await connect(t, "set-rating-legacy");
    const refused = await setRating(client, { ...movie, visibility: "public" });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /did not declare the required capability/);
    assert.equal(readResult(await setRating(client, movie)).data.value, movie.value);
    assert.ok(!(await client.callTool({ name: "get_stats", arguments: {} })).isError);
  });

test("set_rating binds a modern stdio approval to the complete rating and accepts a single continuation",
  { timeout }, async (t) => {
    const client = await connect(t, "set-rating-modern-stdio", {
      options: {
        versionNegotiation: { mode: { pin: "2026-07-28" } },
        capabilities,
        inputRequired: { autoFulfill: false },
      },
    });
    const args = { ...episode, visibility: "public" };
    const key = "confirm_rating_sharing";
    const acceptance = { action: "accept", content: { confirm: true } };

    async function preview() {
      const result = await setRating(client, args, undefined, { allowInputRequired: true });
      assert.equal(result.resultType, "input_required");
      assert.match(result.requestState, /^[a-f0-9-]{36}$/);
      assert.deepEqual(Object.keys(result.inputRequests), [key]);
      const { method, params } = result.inputRequests[key];
      assert.equal(method, "elicitation/create");
      assert.equal(params.mode, "form");
      assert.ok(!params.requestedSchema.required?.includes("confirm"));
      assert.equal(params.requestedSchema.properties.confirm.default, undefined);
      assert.match(params.message, /ID s_a\. Pour l’épisode 2 de la saison 0 \(numérotation TMDB\) de cette série.*8\/10.*visible par tous.*valeur et sa visibilité seront remplacées/);
      assert.ok(!JSON.stringify(result).includes(token));
      return result.requestState;
    }

    function resume(requestState, arguments_ = args, response = acceptance) {
      return setRating(client, arguments_, { requestState, inputResponses: { [key]: response } });
    }

    async function assertInvalid(result) {
      assert.equal(readResult(await result, true).code, "INVALID_CONFIRMATION");
    }

    await assertInvalid(resume(undefined));
    const declined = await preview();
    await assertInvalid(resume(declined, args, { action: "decline" }));
    await assertInvalid(resume(declined));
    const state = await preview();
    for (const altered of [
      { ...show, value: args.value, visibility: args.visibility },
      { ...args, id: "s_other" },
      { ...args, value: 9 },
      { ...args, visibility: "followers" },
      { ...args, visibility: "private" },
      { ...args, season: 1 },
      { ...args, number: 3 },
    ]) {
      await assertInvalid(resume(state, altered));
    }
    assert.ok(!(await client.callTool({ name: "get_stats", arguments: {} })).isError);
    const outcomes = await Promise.all([resume(state), resume(state)]);
    const successes = outcomes.filter((result) => !result.isError);
    const errors = outcomes.filter((result) => result.isError);
    assert.equal(successes.length, 1);
    assert.equal(errors.length, 1);
    assert.equal(readResult(successes[0]).data.value, args.value);
    await assertInvalid(errors[0]);
    await assertInvalid(resume(state));
    assert.ok(!(await client.callTool({ name: "get_stats", arguments: {} })).isError);
  });
