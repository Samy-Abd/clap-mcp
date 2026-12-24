import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

function getHistory(client, args = {}) {
  return client.callTool({ name: "get_history", arguments: args });
}

function historyData(result) {
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent.data;
}

test("get_history is discoverable and validates optional calendar dates over stdio", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "history-empty");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "get_history");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["cursor", "from", "limit", "to"]);
  assert.deepEqual(tool.inputSchema.required ?? [], []);
  assert.equal(tool.inputSchema.additionalProperties, false);

  for (const args of [
    { from: "2026-2-01" },
    { from: "2025-02-29" },
    { to: "2026-04-31" },
    { to: "2026-10-25T00:00:00Z" },
    { to: null },
    { from: "2026-10-26", to: "2026-10-25" },
    { unexpected: true },
  ]) {
    const result = await getHistory(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  assert.deepEqual(historyData(await getHistory(client)), []);
});

test("get_history merges both paginated collections and filters by inclusive local dates", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "history");
  for (const [args, expected] of [
    [{}, ["episode:3", "play_rewatch", "episode:2", "play_first", "play_undated"]],
    [{ from: "2026-10-25", to: "2026-10-26" }, ["play_rewatch", "episode:2", "play_first"]],
    [{ from: "2026-10-26", to: "2026-10-26" }, ["play_rewatch", "episode:2"]],
    [{ from: "2026-10-27" }, ["episode:3"]],
    [{ to: "2026-10-25" }, ["play_first"]],
    [{ from: "2026-10-28" }, []],
  ]) {
    const data = historyData(await getHistory(client, args));
    assert.deepEqual(data.map((entry) => entry.id ?? `episode:${entry.episode.number}`), expected);
    if (args.from === undefined && args.to === undefined) {
      const [, replay, anime, firstPlay, undated] = data;
      assert.deepEqual(replay, {
        type: "movie_play",
        id: "play_rewatch",
        movie: {
          ids: { refract: "m_a", tmdb: 123, imdb: null, tvdb: null },
          type: "movie", is_anime: false, title: "L’Été dernier", original_title: null, year: 2022,
        },
        kind: "rewatch",
        watched_at: { local: "2026-10-26T23:40:00-04:00", tz: "America/New_York" },
      });
      assert.equal(firstPlay.kind, "first_watch");
      assert.deepEqual(firstPlay.watched_at, { local: "2026-10-25", tz: null });
      assert.equal(undated.watched_at, null);
      assert.deepEqual(anime, {
        type: "episode_watch",
        show: {
          ids: { refract: "s_a", tmdb: 456, imdb: null, tvdb: null },
          type: "show", is_anime: true, title: "Un Été Magique", original_title: "A Magical Summer", year: 2022,
        },
        episode: { season: 1, number: 2 },
        episode_tmdb_id: 789,
        watched_at: { local: "2026-10-26T00:15:00+09:00", tz: "Asia/Tokyo" },
        rewatch_count: 3,
        is_special: false,
        runtime_minutes: 24,
      });
    }
  }
});

for (const [scenario, expected] of [
  ["history-scope-error", { code: "INSUFFICIENT_SCOPE", request_id: "history/request-403" }],
  ["history-invalid-page", { code: "INVALID_RESPONSE" }],
]) {
  test(`get_history returns ${expected.code} without partial data`, { timeout: 10000 }, async (t) => {
    const client = await connect(t, scenario);
    const result = await getHistory(client);
    assert.equal(result.isError, true);
    assert.deepEqual(JSON.parse(result.content[0].text), failed(expected));
    assert.deepEqual(result.structuredContent, failed(expected));
    assert.ok(!JSON.stringify(result).includes(token));
  });
}
