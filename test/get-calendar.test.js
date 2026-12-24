import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

function getCalendar(client, args = {}) {
  return client.callTool({ name: "get_calendar", arguments: args });
}

function readResult(result) {
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

test("get_calendar validates inputs and delegates omitted dates and durations to Refract", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "calendar-empty");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "get_calendar");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.destructiveHint, false);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required ?? [], []);
  const { start, days } = tool.inputSchema.properties;
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["days", "start"]);
  assert.equal(start.type, "string");
  assert.equal(days.type, "integer");
  assert.equal(days.minimum, 1);
  assert.equal(days.maximum, 31);

  for (const invalid of [
    { start: "2026-02-29" },
    { start: "2026-11-2" },
    { start: "2026-11-02T00:00:00Z" },
    { days: 0 },
    { days: 32 },
    { days: 1.5 },
    { days: "7" },
    { cursor: "unexpected" },
  ]) {
    const result = await getCalendar(client, invalid);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }

  for (const [args, start, end] of [
    [{}, "2026-11-02", "2026-11-08"],
    [{ start: "2028-02-29" }, "2028-02-29", "2028-03-06"],
    [{ days: 1 }, "2026-11-02", "2026-11-02"],
  ]) {
    const result = await getCalendar(client, args);
    assert.ok(!result.isError, result.content[0]?.text);
    assert.deepEqual(readResult(result), { start, end, timezone: "Europe/Paris", data: [] });
  }
});

test("get_calendar respects Retry-After and projects series and anime without games", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "calendar-retry");
  const result = await getCalendar(client, { start: "2026-11-02", days: 31 });
  assert.ok(!result.isError, result.content[0]?.text);
  const animeEpisode = {
    show: {
      type: "show", is_anime: true, ids: { refract: "s_a", tmdb: 456, imdb: null, tvdb: null },
      title: "Un Été Magique", original_title: "A Magical Summer", year: 2022,
    },
    episode: { season: 0, number: 2 },
    episode_tmdb_id: null,
    name: null,
    air_date: "2026-11-04",
    air_time: { kind: "local_clock", time: "21:00" },
    is_season_premiere: false,
    is_season_finale: true,
    is_mid_season_finale: false,
    watched: false,
  };
  assert.deepEqual(readResult(result), {
    start: "2026-11-02",
    end: "2026-12-02",
    timezone: "Europe/Paris",
    data: [
      {
        show: {
          type: "show", is_anime: false, ids: { refract: "s_series", tmdb: 654, imdb: null, tvdb: null },
          title: "Série du soir", original_title: null, year: 2022,
        },
        episode: { season: 2, number: 1 },
        episode_tmdb_id: 790,
        name: "After Hours",
        air_date: "2026-11-03",
        air_time: { kind: "instant", at: "2026-11-03T20:41:55.120Z" },
        is_season_premiere: true,
        is_season_finale: false,
        is_mid_season_finale: false,
        watched: true,
      },
      animeEpisode,
      { ...animeEpisode, episode: { season: 1, number: 3 }, air_date: "2026-11-06", air_time: null },
    ],
  });
});

for (const [scenario, expected] of [
  ["calendar-scope-error", { code: "INSUFFICIENT_SCOPE", request_id: "calendar/request-403" }],
  ["calendar-invalid-response", { code: "INVALID_RESPONSE" }],
]) {
  test(`get_calendar returns ${expected.code} without exposing Refract details`, { timeout: 30000 }, async (t) => {
    const client = await connect(t, scenario);
    const result = await getCalendar(client);
    assert.equal(result.isError, true);
    assert.deepEqual(readResult(result), failed(expected));
  });
}
