import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

const replayKey = "8E03978E-40D5-43E8-BC93-6894A57F9324";
const movie = { type: "movie", id: "m_a" };
const episode = { type: "episode", id: "s_a", season: 0, number: 2 };
const firstWatchDate = "2026-10-25T18:30:00+02:00";
const rewatchDate = "2026-10-26T23:40:00-04:00";
const timeout = 10000;

// Les tests du contrat d’écriture désactivent le formulaire ; approval-preview.test.js le couvre.
const direct = (t, scenario) => connect(t, scenario, { env: { MCP_CONFIRM_LOG_WATCH: 'false' } });

function logWatch(client, args) {
  return client.callTool({ name: "log_watch", arguments: args });
}

function readResult(result, isError = false) {
  assert.equal(Boolean(result.isError), isError, result.content[0]?.text);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  assert.ok(!JSON.stringify(result).toUpperCase().includes(replayKey));
  return result.structuredContent;
}

test("log_watch exposes a strict film and episode schema and rejects invalid arguments before calling Refract",
  { timeout }, async (t) => {
    const client = await direct(t, "log-watch-invalid");
    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === "log_watch");
    assert.ok(tool);
    assert.match(tool.description, /history:write/);
    assert.deepEqual(tool.annotations, {
      readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true,
    });
    const { properties, required, additionalProperties } = tool.inputSchema;
    assert.deepEqual(Object.keys(properties).sort(), ["id", "idempotency_key", "number", "season", "type", "watched_at"]);
    assert.deepEqual([...required].sort(), ["id", "type"]);
    assert.equal(additionalProperties, false);
    assert.deepEqual([...properties.type.enum].sort(), ["episode", "movie"]);
    assert.match(replayKey, new RegExp(properties.idempotency_key.pattern));
    assert.deepEqual([properties.season.minimum, properties.season.maximum], [0, 10000]);
    assert.deepEqual([properties.number.minimum, properties.number.maximum], [1, 100000]);

    for (const args of [
      {},
      { type: "game", id: "g_a" },
      { ...episode, type: "episode_rewatch" },
      { ...episode, rewatch: true },
      { ...episode, idempotency_key: replayKey },
      { ...episode, season: undefined },
      { ...episode, number: undefined },
      { ...episode, season: -1 },
      { ...episode, season: 10001 },
      { ...episode, number: 0 },
      { ...episode, number: 100001 },
      { ...episode, number: 2.5 },
      { ...movie, season: 0 },
      { ...movie, number: 2 },
      { ...movie, id: "m/a" },
      { ...movie, watched_at: "2026-02-29T18:30:00Z" },
      { ...movie, watched_at: "2026-10-25T18:30:00" },
      { ...movie, watched_at: "2026-10-25T18:30Z" },
      { ...movie, idempotency_key: "invalid" },
    ]) {
      const result = await logWatch(client, args);
      assert.equal(result.isError, true, JSON.stringify(args));
      assert.match(result.content[0].text, /invalid arguments|validation error/i, JSON.stringify(args));
    }
  });

test("log_watch retries a movie write with the original request and returns first watch, rewatch and duplicate",
  { timeout }, async (t) => {
    const client = await direct(t, "log-watch");
    const first = readResult(await logWatch(client, { ...movie, watched_at: firstWatchDate })).data;
    assert.deepEqual([first.result, first.play.id, first.play.kind, first.play.movie.ids.refract, first.play.watched_at.local],
      ["watched", "play_first", "first_watch", "m_a", firstWatchDate]);

    const rewatch = readResult(await logWatch(client, { ...movie, watched_at: rewatchDate })).data;
    assert.deepEqual([rewatch.result, rewatch.play.id, rewatch.play.kind, rewatch.play.watched_at.local],
      ["rewatched", "play_rewatch", "rewatch", rewatchDate]);

    const duplicate = readResult(await logWatch(client, { ...movie, watched_at: "2026-10-26T23:50:00-04:00" }));
    assert.deepEqual(duplicate, { data: { result: "duplicate", play: null } });
  });

test("log_watch writes a TMDB special and preserves its first watch date when called again",
  { timeout }, async (t) => {
    const client = await direct(t, "log-watch");
    const first = readResult(await logWatch(client, episode));
    assert.equal(first.data.show.ids.refract, "s_a");
    assert.equal(first.data.show.is_anime, true);
    assert.equal(first.data.is_special, true);
    assert.deepEqual(first.data.episode, { season: 0, number: 2 });
    assert.deepEqual(first.data.watched_at, { local: "2026-10-26T00:15:00+09:00", tz: "Asia/Tokyo" });
    assert.deepEqual(readResult(await logWatch(client, { ...episode, watched_at: rewatchDate })), first);
  });

test("log_watch supports an explicit key for an identical replay and forwards Refract's mismatch error",
  { timeout }, async (t) => {
    const client = await direct(t, "log-watch-keys");
    const args = { ...movie, idempotency_key: replayKey };
    const first = readResult(await logWatch(client, args));
    assert.equal(first.data.play.id, "play_first");
    assert.deepEqual(readResult(await logWatch(client, args)), first);
    const mismatch = await logWatch(client, { ...args, watched_at: rewatchDate });
    assert.deepEqual(readResult(mismatch, true), failed({ code: "IDEMPOTENCY_KEY_MISMATCH", request_id: "watch/request-422" }));
  });

test("log_watch exposes retry metadata and keeps reflected credentials and malformed successes out of results",
  { timeout }, async (t) => {
    const client = await direct(t, "log-watch-errors");
    for (const [id, expected] of [
      ["m_reflected_error", { code: "INSUFFICIENT_SCOPE" }],
      ["m_reflected_token", { code: "INVALID_RESPONSE", uncertain: true }],
      ["m_reflected_key", { code: "INVALID_RESPONSE", uncertain: true }],
      ["m_a", { code: "INVALID_RESPONSE", uncertain: true }],
      ["m_rate_limit", { code: "RATE_LIMITED", request_id: "watch/request-429", retry_after_seconds: 120 }],
    ]) {
      const result = await logWatch(client, { ...movie, id, idempotency_key: replayKey });
      assert.deepEqual(readResult(result, true), failed(expected), id);
    }
  });


test("log_watch reuses the generated key after an uncertain stdio call", { timeout }, async t => {
  const client = await direct(t, "log-watch-recovery");
  const first = await logWatch(client, movie);
  assert.deepEqual(readResult(first, true), failed({ code: "NETWORK_ERROR", uncertain: true }));
  assert.equal(readResult(await logWatch(client, movie)).data.result, "duplicate");
});
