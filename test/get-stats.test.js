import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

function read(result) {
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

test("get_stats exposes strict empty input and returns profile statistics over stdio", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "stats-retry");
  const tool = (await client.listTools()).tools.find(({ name }) => name === "get_stats");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(tool.inputSchema.properties ?? {}, {});
  assert.deepEqual(tool.inputSchema.required ?? [], []);
  assert.equal(tool.inputSchema.additionalProperties, false);
  const invalid = await client.callTool({ name: "get_stats", arguments: { extra: 1 } });
  assert.equal(invalid.isError, true);
  const result = await client.callTool({ name: "get_stats", arguments: {} });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(read(result), { data: {
    watch_time: { total_minutes: 300, shows_minutes: 100, anime_minutes: 80, movies_minutes: 120 },
    shows: { titles: 2, episodes_watched: 4 }, anime: { titles: 1, episodes_watched: 2 },
    movies: { watched: 1 }, streak: { current_days: 3, longest_days: 9, active_today: true },
    computed_at: "2026-10-27T20:41:55.120Z", refreshing: true,
  } });
});

test("get_stats accepts a null computation date", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "stats-null");
  const result = await client.callTool({ name: "get_stats", arguments: {} });
  assert.equal(result.isError, undefined);
  assert.equal(read(result).data.computed_at, null);
});

for (const [scenario, expected] of [
  ["stats-scope-error", { code: "INSUFFICIENT_SCOPE", request_id: "stats/403" }],
  ["stats-rate-limited", { code: "RATE_LIMITED", request_id: "stats/429", retry_after_seconds: 61 }],
  ["stats-invalid", { code: "INVALID_RESPONSE" }],
  ["stats-reflected", { code: "INVALID_RESPONSE" }],
]) {
  test(`get_stats reports ${scenario}`, { timeout: 30000 }, async (t) => {
    const client = await connect(t, scenario);
    const result = await client.callTool({ name: "get_stats", arguments: {} });
    assert.equal(result.isError, true);
    assert.deepEqual(read(result), failed(expected));
  });
}
