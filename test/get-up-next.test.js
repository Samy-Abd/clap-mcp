import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

function getUpNext(client, args = {}) {
  return client.callTool({ name: "get_up_next", arguments: args });
}

function readResult(result) {
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

test("get_up_next exposes a strict empty input and returns an empty list over stdio", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "up-next-empty");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "get_up_next");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.destructiveHint, false);
  assert.equal(tool.inputSchema.type, "object");
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["cursor", "limit"]);
  assert.deepEqual(tool.inputSchema.required ?? [], []);
  assert.equal(tool.inputSchema.additionalProperties, false);

  const invalid = await getUpNext(client, { limit: 0 });
  assert.equal(invalid.isError, true);
  assert.match(invalid.content[0].text, /invalid arguments|validation error/i);

  const empty = await getUpNext(client);
  assert.ok(!empty.isError, empty.content[0]?.text);
  assert.deepEqual(readResult(empty), { data: [] });
});

test("get_up_next retries the same cursor and preserves all series and anime fields in page order", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "up-next-paginated");
  const result = await getUpNext(client);
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(readResult(result), {
    data: [
      {
        show: {
          ids: { refract: "s_series", tmdb: 654, imdb: null, tvdb: null },
          type: "show", is_anime: false, title: "Série du soir", original_title: null, year: 2022,
        },
        status: "up_to_date",
        next_episode: {
          season: 2, number: 1, episode_tmdb_id: 790, name: "After Hours", aired: false,
          is_season_premiere: true, is_season_finale: false, is_mid_season_finale: false,
        },
        aired_episodes: 8,
        remaining_episodes: 0,
        revisit: null,
        last_watched_at: "2026-10-27T20:41:55.120Z",
      },
      {
        show: {
          ids: { refract: "s_a", tmdb: 456, imdb: null, tvdb: null },
          type: "show", is_anime: true, title: "Un Été Magique", original_title: "A Magical Summer", year: 2022,
        },
        status: "completed",
        next_episode: {
          season: 1, number: 1, episode_tmdb_id: null, name: null, aired: true,
          is_season_premiere: true, is_season_finale: true, is_mid_season_finale: false,
        },
        aired_episodes: 1,
        remaining_episodes: 1,
        revisit: {
          run_number: 3, started_at: "2026-10-27T20:41:55Z", start: null, end: null,
          watched_episodes: 0, skipped_episodes: 0, total_episodes: 1,
        },
        last_watched_at: null,
      },
      {
        show: {
          ids: { refract: "s_caught_up", tmdb: 591, imdb: null, tvdb: null },
          type: "show", is_anime: false, title: "Série du soir", original_title: null, year: 2022,
        },
        status: "up_to_date",
        next_episode: null,
        aired_episodes: 8,
        remaining_episodes: 0,
        revisit: null,
        last_watched_at: "2026-10-27T20:41:55.120Z",
      },
    ],
  });
});

for (const [label, scenario, expected] of [
  ["a missing scope", "up-next-scope-error", { code: "INSUFFICIENT_SCOPE", request_id: "up-next/request-403" }],
  ["a repeated cursor", "up-next-repeated-cursor", { code: "INVALID_RESPONSE" }],
  ["an oversized page", "up-next-too-many-items", { code: "INVALID_RESPONSE" }],
  ["a reflected token", "up-next-reflected-token", { code: "INVALID_RESPONSE" }],
]) {
  test(`get_up_next reports ${label} without partial data`, { timeout: 30000 }, async (t) => {
    const client = await connect(t, scenario);
    const result = await getUpNext(client);
    assert.equal(result.isError, true);
    assert.deepEqual(readResult(result), failed(expected));
  });
}
