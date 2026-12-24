import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

function call(client, args = {}) {
  return client.callTool({ name: "get_analytics", arguments: args });
}

function body(result) {
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

function data(result) {
  assert.ok(!result.isError, result.content[0]?.text);
  return body(result).data;
}

function counts(first = 0, rewatches = 0, episodes = 0) {
  return { movie_first_watches: first, movie_rewatches: rewatches, episode_first_watches: episodes };
}

test("get_analytics exposes strict optional arguments and reports empty history over stdio", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "history-empty");
  const tool = (await client.listTools()).tools.find(({ name }) => name === "get_analytics");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required ?? [], []);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["from", "group_by", "media_type", "to"]);
  assert.equal(tool.inputSchema.properties.group_by.default, "month");
  for (const args of [
    { from: "2025-02-29" },
    { to: "2026-10-25T00:00:00Z" },
    { from: "2026-10-26", to: "2026-10-25" },
    { group_by: "week" },
    { media_type: "game" },
    { extra: true },
  ]) {
    const result = await call(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  assert.deepEqual(data(await call(client)), { group_by: "month", totals: counts(), periods: [], undated: counts() });
});

test("get_analytics groups paginated history by local date and follows an empty page", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "history");
  assert.deepEqual(data(await call(client)), {
    group_by: "month", totals: counts(1, 2, 2),
    periods: [{ period: "2026-10", ...counts(1, 1, 2) }],
    undated: counts(0, 1),
  });
  assert.deepEqual(data(await call(client, { from: "2026-10-25", to: "2026-10-26", group_by: "day" })), {
    group_by: "day", totals: counts(1, 1, 1),
    periods: [{ period: "2026-10-25", ...counts(1) }, { period: "2026-10-26", ...counts(0, 1, 1) }],
    undated: counts(),
  });
  assert.deepEqual(data(await call(client, { from: "2026-10-27", group_by: "year" })), {
    group_by: "year", totals: counts(0, 0, 1),
    periods: [{ period: "2026", ...counts(0, 0, 1) }],
    undated: counts(),
  });
});

test("get_analytics groups anime films and anime episodes in chronological order", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "analytics-anime");
  assert.deepEqual(data(await call(client, { media_type: "anime", group_by: "year" })), {
    group_by: "year", totals: counts(2, 0, 2),
    periods: [{ period: "2025", ...counts(1) }, { period: "2026", ...counts(1, 0, 2) }],
    undated: counts(),
  });
});

for (const [mediaType, expected] of [["movie", counts(1, 2)], ["show", counts(0, 0, 1)]]) {
  test(`get_analytics only requests the relevant history for ${mediaType}`, { timeout: 10000 }, async (t) => {
    const client = await connect(t, `analytics-${mediaType}`);
    assert.deepEqual(data(await call(client, { media_type: mediaType })).totals, expected);
  });
}

test("get_analytics retries the same cursor on 429", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "analytics-retry");
  assert.deepEqual(data(await call(client)).totals, counts(1, 2, 2));
});

for (const [scenario, expected] of [
  ["history-scope-error", { code: "INSUFFICIENT_SCOPE", request_id: "history/request-403" }],
  ["history-invalid-page", { code: "INVALID_RESPONSE" }],
  ["analytics-invalid-date", { code: "INVALID_RESPONSE" }],
  ["analytics-reflected", { code: "INVALID_RESPONSE" }],
]) {
  test(`get_analytics reports ${scenario} without partial aggregates`, { timeout: 10000 }, async (t) => {
    const client = await connect(t, scenario);
    const result = await call(client);
    assert.equal(result.isError, true);
    assert.deepEqual(body(result), failed(expected));
  });
}
