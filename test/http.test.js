import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { failed } from './fixtures/error-body.js';
import { exerciseUpdateListApproval, modernApprovalOptions } from './fixtures/update-list-approval.js';
import { exerciseStatusApproval, statusApprovalOptions } from './fixtures/set-status-approval.js';

const root = fileURLToPath(new URL("../", import.meta.url));
const refractToken = "refract-fake-test-token";
const httpToken = "http-fake-test-token-synthetic-secret-0123456789";
const authorization = `Bearer ${httpToken}`;
const execFileAsync = promisify(execFile);

test('set_status validates exact one-use movie and unknown approvals over modern HTTP', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'status-approval-modern', statusApprovalOptions);
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  await exerciseStatusApproval(client, refractToken);
});

test('set_status fails closed for movie and unknown completion on legacy HTTP but preserves direct statuses', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'status-approval-legacy', {
    capabilities: { elicitation: { form: {} } },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const call = (id, status) => client.callTool({ name: 'set_status', arguments: { id, status } });
  for (const id of ['m_a', 'unknown']) {
    const refused = await call(id, 'completed');
    assert.equal(refused.isError, true);
    assert.equal(refused.structuredContent.code, 'CONFIRMATION_UNAVAILABLE');
  }
  for (const status of ['completed', 'planned', 'in_progress', 'on_hold', 'dropped', 'up_to_date']) {
    const result = await call('s_a', status);
    assert.ok(!result.isError, result.content[0]?.text);
    assert.equal(result.structuredContent.data.status, status);
  }
  const checkpoint = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!checkpoint.isError, checkpoint.content[0]?.text);
});

test('set_rating refuses sharing over authenticated legacy HTTP and writes a private rating', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'set-rating-legacy', {
    capabilities: { elicitation: { form: {} } },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const call = { name: 'set_rating', arguments: { target: 'movie', id: 'm_a', value: 7 } };
  const omitted = await client.callTool(call);
  assert.equal(omitted.isError, true);
  assert.match(omitted.content[0].text, /invalid arguments|validation error/i);
  for (const visibility of ['public', 'followers']) {
    const refused = await client.callTool({ ...call, arguments: { ...call.arguments, visibility } });
    assert.equal(refused.isError, true);
    assert.equal(refused.structuredContent.code, 'CONFIRMATION_UNAVAILABLE');
  }
  const result = await client.callTool({ ...call, arguments: { ...call.arguments, visibility: 'private' } });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.equal(result.structuredContent.data.value, 7);
  const after = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!after.isError, after.content[0]?.text);
});

test('set_rating requires separate modern HTTP approval for a public rating and a followers rating', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'set-rating-modern-http', {
    versionNegotiation: { mode: { pin: '2026-07-28' } },
    capabilities: { elicitation: { form: {} } },
    inputRequired: { autoFulfill: false },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const publicCall = {
    name: 'set_rating', arguments: { target: 'episode', id: 's_a', season: 0, number: 2, value: 8, visibility: 'public' },
  };
  const followersCall = { name: 'set_rating', arguments: { target: 'show', id: 's_a', value: 9, visibility: 'followers' } };
  const key = 'confirm_rating_sharing';
  const acceptance = { action: 'accept', content: { confirm: true } };

  async function preview(call, message) {
    const result = await client.callTool(call, { allowInputRequired: true });
    assert.equal(result.resultType, 'input_required');
    const { method, params } = result.inputRequests[key];
    assert.equal(method, 'elicitation/create');
    assert.equal(params.mode, 'form');
    assert.match(params.message, message);
    assert.match(params.message, /valeur et sa visibilité seront remplacées/);
    return result.requestState;
  }

  function resume(call, requestState, response = acceptance) {
    return client.callTool({ ...call, requestState, inputResponses: { [key]: response } });
  }

  async function assertInvalid(response) {
    const result = await response;
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, 'INVALID_CONFIRMATION');
  }

  const publicMessage = /"Le Film".*ID s_a\. Pour l’épisode 2 de la saison 0 \(numérotation TMDB\) de cette série.*8\/10.*visible par tous/;
  const followersMessage = /"Le Film".*ID s_a\. Pour cette série ou cet anime.*9\/10.*visible par vos abonnés/;
  const declined = await preview(publicCall, publicMessage);
  await assertInvalid(resume(publicCall, declined, { action: 'decline' }));
  await assertInvalid(resume(publicCall, declined));
  const publicState = await preview(publicCall, publicMessage);
  const followersState = await preview(followersCall, followersMessage);
  await assertInvalid(resume(followersCall, publicState));
  await assertInvalid(resume({ ...publicCall, arguments: { ...publicCall.arguments, visibility: 'private' } }, publicState));
  const before = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!before.isError, before.content[0]?.text);

  for (const [call, state] of [[publicCall, publicState], [followersCall, followersState]]) {
    const result = await resume(call, state);
    assert.ok(!result.isError, result.content[0]?.text);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.equal(result.structuredContent.data.value, call.arguments.value);
    assert.ok(!JSON.stringify(result).includes(refractToken));
    assert.ok(!JSON.stringify(result).includes(httpToken));
    await assertInvalid(resume(call, state));
  }

  const after = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!after.isError, after.content[0]?.text);
});

test('exports CSV over authenticated Streamable HTTP', { timeout: 30000 }, async t => {
  const { csv } = await import('./fixtures/export-fetch.js');
  const { client, endpoint } = await connectServer(t, 'export-lists');
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { authorization } },
  }));
  const result = await client.callTool({ name: 'export_data', arguments: { dataset: 'lists', format: 'csv' } });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(result.structuredContent, { data: { dataset: 'lists', format: 'csv', count: 1, content: csv }, next_cursor: null, has_more: false });
  assert.equal(result.content[0].text, csv);
  assert.equal(JSON.stringify(result).includes(refractToken), false);
});

test('remove_rating fails closed over legacy stateless HTTP', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'remove-rating-legacy-http', {
    capabilities: { elicitation: { form: {} } },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const args = { target: 'movie', id: 'retry' };
  const result = await client.callTool({ name: 'remove_rating', arguments: args });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.code, 'CONFIRMATION_UNAVAILABLE');
  const forged = await client.callTool({
    name: 'remove_rating', arguments: { ...args, confirm: true, confirmation_id: 'old' },
  });
  assert.equal(forged.isError, true);
  assert.match(forged.content[0].text, /invalid arguments|validation error/i);
  const after = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!after.isError, after.content[0]?.text);
});

test('remove_rating confirms across authenticated modern HTTP requests and rejects replay', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'remove-rating-modern-http', {
    versionNegotiation: { mode: { pin: '2026-07-28' } },
    capabilities: { elicitation: { form: {} } },
    inputRequired: { autoFulfill: false },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const args = { target: 'episode', id: 'show', season: 0, number: 2 };
  const call = { name: 'remove_rating', arguments: args };
  const key = 'confirm_rating_removal';

  const declinedPreview = await client.callTool(call, { allowInputRequired: true });
  assert.equal(declinedPreview.resultType, 'input_required');
  const declined = await client.callTool({
    ...call, requestState: declinedPreview.requestState, inputResponses: { [key]: { action: 'decline' } },
  });
  assert.equal(declined.isError, true);
  assert.equal(declined.structuredContent.code, 'INVALID_CONFIRMATION');

  const preview = await client.callTool(call, { allowInputRequired: true });
  assert.equal(preview.resultType, 'input_required');
  assert.match(preview.requestState, /^[a-f0-9-]{36}$/);
  const { method, params } = preview.inputRequests[key];
  assert.equal(method, 'elicitation/create');
  assert.equal(params.mode, 'form');
  assert.match(params.message, /"Le Film".*ID show\. La note de l’épisode 2 de la saison 0 \(numérotation TMDB\) de cette série sera supprimée/);
  const before = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!before.isError, before.content[0]?.text);

  const approved = { ...call, requestState: preview.requestState, inputResponses: { [key]: { action: 'accept', content: { confirm: true } } } };
  const result = await client.callTool(approved);
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(result.structuredContent, { data: { ...args, removed: true } });
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(refractToken));
  assert.ok(!JSON.stringify(result).includes(httpToken));
  const replay = await client.callTool(approved);
  assert.equal(replay.isError, true);
  assert.equal(replay.structuredContent.code, 'INVALID_CONFIRMATION');
  const after = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!after.isError, after.content[0]?.text);
});

async function connectServer(t, scenario, clientOptions, extraEnv = {}) {
  const child = spawn(process.execPath, ["--import", "./test/fixtures/refract-fetch.js", "src/http.js"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: "0",
      MCP_HTTP_HOST: '127.0.0.1',
      MCP_TOOL_PROFILE: 'full',
      MCP_EXPORT_DATASETS: 'library,watchlist,history,ratings,lists,list_items',
      REFRACT_TOKEN: refractToken,
      MCP_HTTP_TOKEN: httpToken,
      REFRACT_TEST_SCENARIO: scenario,
      ...extraEnv,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const closed = once(child, "close");
  const client = new Client({ name: "clap-mcp-http-tests", version: "1.0.0" }, clientOptions);
  t.after(async () => {
    try {
      await client.close();
    } finally {
      child.kill();
      await closed;
    }
  });

  let diagnostics = "";
  const listening = new Promise((resolve) => {
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      diagnostics += chunk;
      const match = /Clap MCP HTTP listening on http:\/\/127\.0\.0\.1:(\d+)\/mcp\r?\n/.exec(diagnostics);
      if (match) resolve(new URL(`http://127.0.0.1:${match[1]}/mcp`));
    });
  });
  const endpoint = await Promise.race([
    listening,
    closed.then(([code, signal]) => {
      throw new Error(`HTTP server stopped (${code ?? signal}): ${diagnostics}`);
    }),
    once(AbortSignal.timeout(20000), "abort").then(() => {
      throw new Error(`HTTP server did not start: ${diagnostics}`);
    }),
  ]);

  return { client, endpoint, get diagnostics() { return diagnostics; } };
}

test('HTTP audit observes known, unknown and disabled calls without echoing request data', { timeout: 30000 }, async t => {
  const server = await connectServer(t, 'search-and-library', undefined, { MCP_TOOL_PROFILE: 'read-only' });
  const { client, endpoint } = server;
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const secretArg = 'private-title-should-not-be-logged';
  await client.callTool({ name: 'search_library', arguments: { query: secretArg } });
  await assert.rejects(client.callTool({ name: 'not_a_tool', arguments: { secret: secretArg } }));
  await assert.rejects(client.callTool({ name: 'remove_from_library', arguments: { id: 'm_a' } }));
  await new Promise(resolve => setTimeout(resolve, 30));
  const lines = server.diagnostics.split(/\r?\n/).filter(line => line.includes('"event":"mcp_tool_call"'));
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.map(line => JSON.parse(line).tool), ['search_library', 'unknown_tool', 'remove_from_library']);
  assert.equal(lines.join('\n').includes(secretArg), false);
  assert.equal(lines.join('\n').includes(refractToken), false);
  assert.equal(lines.join('\n').includes(httpToken), false);
  assert.ok(lines.every(line => JSON.parse(line).duration_ms >= 0));
});

test("serves Refract tools over authenticated Streamable HTTP", { timeout: 30000 }, async (t) => {
  const server = await connectServer(t, "search-and-library", undefined, { MCP_CONFIRM_LOG_WATCH: 'false' });
  const { client, endpoint } = server;
  for (const { path = endpoint, method = "POST", headers, status } of [
    { status: 401 },
    { headers: { authorization: `Bearer ${refractToken}` }, status: 401 },
    { headers: { authorization, origin: "https://example.test" }, status: 403 },
    { method: "OPTIONS", headers: { origin: "https://example.test" }, status: 403 },
    { path: new URL("/other", endpoint), headers: { authorization }, status: 404 },
  ]) {
    const response = await fetch(path, { method, headers, signal: t.signal });
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    if (status === 401) assert.equal(response.headers.get("www-authenticate"), "Bearer");
    assert.equal(await response.text(), "");
  }

  const legacy = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "clap-mcp-legacy-tests", version: "1.0.0" },
      },
    }),
    signal: t.signal,
  });
  assert.equal(legacy.status, 200);
  assert.match(legacy.headers.get("cache-control") ?? "", /\bno-store\b/i);
  assert.equal(legacy.headers.has("mcp-session-id"), false);
  assert.match(legacy.headers.get("content-type") ?? "", /^text\/event-stream\b/i);
  const initialization = (await legacy.text()).split(/\r?\n/).find((line) => line.startsWith("data: "));
  assert.ok(initialization);
  assert.equal(JSON.parse(initialization.slice("data: ".length)).result.protocolVersion, "2025-03-26");

  const responseHeaders = [];
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { authorization } },
    async fetch(input, options) {
      const response = await fetch(input, options);
      responseHeaders.push(response.headers);
      return response;
    },
  });
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.ok(tools.some(({ name }) => name === "search_library"));
  assert.ok(tools.some(({ name }) => name === "get_library"));
  assert.ok(tools.some(({ name }) => name === "get_library_entry"));
  assert.ok(tools.some(({ name }) => name === "get_history"));
  assert.ok(tools.some(({ name }) => name === "get_up_next"));
  assert.ok(tools.some(({ name }) => name === "get_watchlist"));
  assert.ok(tools.some(({ name }) => name === "get_ratings"));
  assert.ok(tools.some(({ name }) => name === "get_stats"));
  assert.ok(tools.some(({ name }) => name === "get_analytics"));
  assert.ok(tools.some(({ name }) => name === "get_calendar"));
  assert.ok(tools.some(({ name }) => name === "get_lists"));
  assert.ok(tools.some(({ name }) => name === "get_list_items"));
  assert.ok(tools.some(({ name }) => name === "log_watch"));
  assert.ok(tools.some(({ name }) => name === "set_rating"));
  assert.ok(tools.some(({ name }) => name === "set_status"));
  assert.ok(tools.some(({ name }) => name === "set_watchlist"));
  assert.ok(tools.some(({ name }) => name === "remove_from_library"));

  const result = await client.callTool({ name: "search_library", arguments: { query: "ETE" } });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(
    result.structuredContent.data.map(({ ids, type, is_anime }) => [ids.refract, type, is_anime]),
    [["m_a", "movie", false], ["s_a", "show", true]],
  );
  const invalidLibrary = await client.callTool({ name: "get_library", arguments: { anime: "true" } });
  assert.equal(invalidLibrary.isError, true);
  const library = await client.callTool({ name: "get_library", arguments: { type: "show", anime: true } });
  assert.ok(!library.isError, library.content[0]?.text);
  assert.deepEqual(JSON.parse(library.content[0].text), library.structuredContent);
  assert.deepEqual(
    library.structuredContent.data.map(({ ids, type, is_anime }) => [ids.refract, type, is_anime]),
    [["s_a", "show", true]],
  );
  const entry = await client.callTool({ name: "get_library_entry", arguments: { id: "s_a" } });
  assert.ok(!entry.isError, entry.content[0]?.text);
  assert.deepEqual(JSON.parse(entry.content[0].text), entry.structuredContent);
  const { ids, type, is_anime, rating } = entry.structuredContent.data;
  assert.deepEqual([ids.refract, type, is_anime, rating], ["s_a", "show", true, 9]);

  const history = await client.callTool({
    name: "get_history",
    arguments: { from: "2026-10-25", to: "2026-10-26" },
  });
  assert.ok(!history.isError, history.content[0]?.text);
  assert.deepEqual(JSON.parse(history.content[0].text), history.structuredContent);
  const { data: historyEntries } = history.structuredContent;
  assert.equal(historyEntries.length, 3);
  const [rewatch, anime, firstWatch] = historyEntries;
  assert.deepEqual(
    [rewatch.type, rewatch.id, rewatch.movie.ids.refract, rewatch.kind, rewatch.watched_at.local],
    ["movie_play", "play_rewatch", "m_a", "rewatch", "2026-10-26T23:40:00-04:00"],
  );
  assert.deepEqual(
    [anime.type, anime.show.ids.refract, anime.show.is_anime, anime.episode, anime.rewatch_count],
    ["episode_watch", "s_a", true, { season: 1, number: 2 }, 3],
  );
  assert.deepEqual(
    [firstWatch.type, firstWatch.id, firstWatch.movie.ids.refract, firstWatch.kind, firstWatch.watched_at.local],
    ["movie_play", "play_first", "m_a", "first_watch", "2026-10-25"],
  );
  const invalidHistory = await client.callTool({
    name: "get_history",
    arguments: { from: "2026-10-26", to: "2026-10-25" },
  });
  assert.equal(invalidHistory.isError, true);
  assert.match(invalidHistory.content[0].text, /invalid arguments|validation error/i);

  const upNext = await client.callTool({ name: "get_up_next", arguments: {} });
  assert.ok(!upNext.isError, upNext.content[0]?.text);
  assert.deepEqual(JSON.parse(upNext.content[0].text), upNext.structuredContent);
  assert.deepEqual(
    upNext.structuredContent.data.map(({ show, status, next_episode }) => [
      show.ids.refract, status, next_episode.season, next_episode.number, next_episode.aired,
    ]),
    [["s_series", "up_to_date", 2, 1, false]],
  );

  const watchlist = await client.callTool({ name: "get_watchlist", arguments: { type: "show", anime: false } });
  assert.ok(!watchlist.isError, watchlist.content[0]?.text);
  assert.deepEqual(JSON.parse(watchlist.content[0].text), watchlist.structuredContent);
  assert.deepEqual(watchlist.structuredContent.data.map(({ ids, type, status, is_anime }) => [
    ids.refract, type, status, is_anime,
  ]), [["s_series", "show", "planned", false]]);

  const stats = await client.callTool({ name: "get_stats", arguments: {} });
  assert.ok(!stats.isError, stats.content[0]?.text);
  assert.deepEqual(JSON.parse(stats.content[0].text), stats.structuredContent);
  assert.equal(stats.structuredContent.data.watch_time.total_minutes, 300);
  assert.equal(stats.structuredContent.data.refreshing, true);
  assert.equal("games" in stats.structuredContent.data, false);

  const analytics = await client.callTool({
    name: "get_analytics",
    arguments: { from: "2026-10-25", to: "2026-10-26", group_by: "day" },
  });
  assert.ok(!analytics.isError, analytics.content[0]?.text);
  assert.deepEqual(JSON.parse(analytics.content[0].text), analytics.structuredContent);
  assert.deepEqual(analytics.structuredContent.data, {
    group_by: "day",
    totals: { movie_first_watches: 1, movie_rewatches: 1, episode_first_watches: 1 },
    periods: [
      { period: "2026-10-25", movie_first_watches: 1, movie_rewatches: 0, episode_first_watches: 0 },
      { period: "2026-10-26", movie_first_watches: 0, movie_rewatches: 1, episode_first_watches: 1 },
    ],
    undated: { movie_first_watches: 0, movie_rewatches: 0, episode_first_watches: 0 },
  });

  const lists = await client.callTool({ name: "get_lists", arguments: { limit: 2 } });
  assert.ok(!lists.isError, lists.content[0]?.text);
  assert.deepEqual(JSON.parse(lists.content[0].text), lists.structuredContent);
  const { data: listEntries, next_cursor: cursor, has_more: hasMoreLists } = lists.structuredContent;
  assert.deepEqual(listEntries.map(({ id, is_smart }) => [id, is_smart]), [
    ["list_weekend", false],
  ]);
  assert.equal(cursor, "Ab_-9Q");
  assert.equal(hasMoreLists, true);
  const nextLists = await client.callTool({ name: "get_lists", arguments: { limit: 2, cursor } });
  assert.ok(!nextLists.isError, nextLists.content[0]?.text);
  assert.deepEqual(JSON.parse(nextLists.content[0].text), nextLists.structuredContent);
  assert.deepEqual(nextLists.structuredContent, { data: [], next_cursor: "q_8-B", has_more: true });

  const listItems = await client.callTool({ name: "get_list_items", arguments: { id: listEntries[0].id } });
  assert.ok(!listItems.isError, listItems.content[0]?.text);
  assert.deepEqual(JSON.parse(listItems.content[0].text), listItems.structuredContent);
  const { data: items, next_cursor: listItemsCursor, has_more: hasMoreListItems } = listItems.structuredContent;
  assert.deepEqual(items.map(({ ids, position }) => [ids.refract, position]), [["s_a", 4], ["m_a", 9]]);
  assert.equal(listItemsCursor, null);
  assert.equal(hasMoreListItems, false);

  const ratings = await client.callTool({ name: "get_ratings", arguments: { target: "episode" } });
  assert.ok(!ratings.isError, ratings.content[0]?.text);
  assert.deepEqual(JSON.parse(ratings.content[0].text), ratings.structuredContent);
  assert.deepEqual(ratings.structuredContent, {
    data: [{
      target: "episode", value: 10, work: null,
      episode: { show_tmdb_id: 456, season: 1, number: 2, episode_tmdb_id: null },
      completed_on: { local: "2026-10-25", tz: null },
      rated_at: "2026-10-26T20:41:55.120Z", updated_at: "2026-10-27T20:41:55.120Z",
    }],
  });

  const loggedMovie = await client.callTool({
    name: "log_watch",
    arguments: { type: "movie", id: "m_a", watched_at: "2026-10-25T18:30:00+02:00" },
  });
  assert.ok(!loggedMovie.isError, loggedMovie.content[0]?.text);
  assert.deepEqual(JSON.parse(loggedMovie.content[0].text), loggedMovie.structuredContent);
  const { result: movieResult, play } = loggedMovie.structuredContent.data;
  assert.deepEqual([movieResult, play.movie.ids.refract, play.watched_at.local], ["watched", "m_a", "2026-10-25T18:30:00+02:00"]);

  const loggedEpisode = await client.callTool({
    name: "log_watch",
    arguments: { type: "episode", id: "s_a", season: 0, number: 2 },
  });
  assert.ok(!loggedEpisode.isError, loggedEpisode.content[0]?.text);
  assert.deepEqual(JSON.parse(loggedEpisode.content[0].text), loggedEpisode.structuredContent);
  const { show, episode, is_special } = loggedEpisode.structuredContent.data;
  assert.deepEqual([show.ids.refract, episode, is_special], ["s_a", { season: 0, number: 2 }, true]);

  const setEpisodeRating = await client.callTool({
    name: "set_rating",
    arguments: { target: "episode", id: "s_a", season: 0, number: 2, value: 8, visibility: "private" },
  });
  assert.ok(!setEpisodeRating.isError, setEpisodeRating.content[0]?.text);
  assert.deepEqual(JSON.parse(setEpisodeRating.content[0].text), setEpisodeRating.structuredContent);
  assert.deepEqual(setEpisodeRating.structuredContent, {
    data: {
      target: "episode", value: 8, work: null,
      episode: { show_tmdb_id: 456, season: 0, number: 2, episode_tmdb_id: null },
      completed_on: null,
      rated_at: "2026-10-26T20:41:55.120Z", updated_at: "2026-10-27T20:41:55.120Z",
    },
  });

  const setMovieStatus = await client.callTool({
    name: "set_status",
    arguments: { id: "m_a", status: "planned" },
  });
  assert.ok(!setMovieStatus.isError, setMovieStatus.content[0]?.text);
  assert.deepEqual(JSON.parse(setMovieStatus.content[0].text), setMovieStatus.structuredContent);
  const { data: planned } = setMovieStatus.structuredContent;
  assert.deepEqual([planned.type, planned.ids.refract, planned.status], ["movie", "m_a", "planned"]);

  const watchlistId = "m_watchlist";
  const addedToWatchlist = await client.callTool({
    name: "set_watchlist",
    arguments: { id: watchlistId, action: "add" },
  });
  assert.ok(!addedToWatchlist.isError, addedToWatchlist.content[0]?.text);
  assert.deepEqual(JSON.parse(addedToWatchlist.content[0].text), addedToWatchlist.structuredContent);
  const { data: added } = addedToWatchlist.structuredContent;
  assert.deepEqual([added.ids.refract, added.status], [watchlistId, "planned"]);

  const removeWatchlistItem = { id: watchlistId, action: "remove" };
  const refusedWatchlistRemoval = await client.callTool({
    name: "set_watchlist",
    arguments: removeWatchlistItem,
  });
  assert.equal(refusedWatchlistRemoval.isError, true);
  assert.equal(refusedWatchlistRemoval.structuredContent.code, "CONFIRMATION_UNAVAILABLE");

  const invalidWatchlistRemoval = await client.callTool({
    name: "set_watchlist",
    arguments: { ...removeWatchlistItem, confirm: true },
  });
  assert.equal(invalidWatchlistRemoval.isError, true);
  assert.match(invalidWatchlistRemoval.content[0].text, /invalid arguments|validation error/i);

  const calendar = await client.callTool({
    name: "get_calendar",
    arguments: { start: "2026-11-02", days: 7 },
  });
  assert.ok(!calendar.isError, calendar.content[0]?.text);
  assert.deepEqual(JSON.parse(calendar.content[0].text), calendar.structuredContent);
  const { start, end, timezone, data: episodes } = calendar.structuredContent;
  assert.deepEqual([start, end, timezone], ["2026-11-02", "2026-11-08", "Europe/Paris"]);
  assert.deepEqual(episodes.map(({ show, episode }) => [show.ids.refract, episode.season, episode.number]), [
    ["s_series", 2, 1],
    ["s_a", 0, 2],
    ["s_a", 1, 3],
  ]);
  assert.equal("games" in calendar.structuredContent, false);

  assert.ok(responseHeaders.length > 0);
  for (const headers of responseHeaders) {
    assert.match(headers.get("cache-control") ?? "", /\bno-store\b/i);
    assert.equal(headers.has("mcp-session-id"), false);
  }
  const surfaced = server.diagnostics + JSON.stringify([
    tools, result, invalidLibrary, library, entry, history, invalidHistory, upNext, watchlist, stats, analytics, ratings, loggedMovie, loggedEpisode,
    setEpisodeRating, setMovieStatus, addedToWatchlist, refusedWatchlistRemoval, invalidWatchlistRemoval, calendar,
    responseHeaders.map((headers) => [...headers]),
  ]);
  assert.ok(!surfaced.includes(httpToken));
  assert.ok(!surfaced.includes(refractToken));
});

test("set_watchlist confirms through separate authenticated modern HTTP requests", { timeout: 30000 }, async (t) => {
  const { client, endpoint } = await connectServer(t, "set-watchlist-continuations", {
    versionNegotiation: { mode: { pin: "2026-07-28" } },
    capabilities: { elicitation: { form: {} } },
    inputRequired: { autoFulfill: true },
  });
  let prompts = 0;
  client.setRequestHandler("elicitation/create", ({ params }) => {
    prompts++;
    assert.equal(params.mode, "form");
    assert.match(params.message, /m_watchlist.*planned.*note, une critique ou un visionnage/);
    assert.ok(!params.requestedSchema.required?.includes("confirm"));
    if (prompts === 1) return { action: "decline" };
    return { action: "accept", content: { confirm: true } };
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));

  const add = { name: "set_watchlist", arguments: { id: "A", action: "add" } };
  const remove = { name: "set_watchlist", arguments: { id: "m_watchlist", action: "remove" } };
  const first = await client.callTool(add);
  assert.equal(first.structuredContent?.data.ids.refract, "A", first.content[0]?.text);
  const refused = await client.callTool(remove);
  assert.equal(refused.isError, true);
  assert.equal(refused.structuredContent.code, "INVALID_CONFIRMATION");
  const removed = await client.callTool(remove);
  assert.ok(!removed.isError, removed.content[0]?.text);
  assert.deepEqual(removed.structuredContent, { data: { ...remove.arguments, on_watchlist: false } });
  assert.deepEqual(JSON.parse(removed.content[0].text), removed.structuredContent);
  assert.ok(!JSON.stringify(removed).includes(refractToken));
  assert.equal(prompts, 2);

  const last = await client.callTool(add);
  assert.equal(last.structuredContent?.data.ids.refract, "A", last.content[0]?.text);
});

test("remove_from_library fails closed on legacy stateless HTTP",
  { timeout: 30000 }, async (t) => {
    const { client, endpoint } = await connectServer(t, "remove-from-library-legacy-http", {
      capabilities: { elicitation: { form: {} } },
    });
    await client.connect(new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { authorization } },
    }));
    const result = await client.callTool({ name: "remove_from_library", arguments: { id: "m_remove" } });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, "CONFIRMATION_UNAVAILABLE");
    const forged = await client.callTool({
      name: "remove_from_library", arguments: { id: "m_remove", confirm: true, confirmation_id: "old" },
    });
    assert.equal(forged.isError, true);
    assert.match(forged.content[0].text, /invalid arguments|validation error/i);
    const after = await client.callTool({ name: "get_stats", arguments: {} });
    assert.ok(!after.isError, after.content[0]?.text);
  });

test("confirms remove_from_library across separate authenticated modern HTTP requests",
  { timeout: 30000 }, async (t) => {
    const { client, endpoint } = await connectServer(t, "remove-from-library-http", {
      versionNegotiation: { mode: { pin: "2026-07-28" } },
      capabilities: { elicitation: { form: {} } },
      inputRequired: { autoFulfill: false },
    });
    await client.connect(new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { authorization } },
    }));
    const id = "m_remove";
    const call = { name: "remove_from_library", arguments: { id } };
    const key = "confirm_library_removal";
    const declinedPreview = await client.callTool(call, { allowInputRequired: true });
    assert.equal(declinedPreview.resultType, "input_required");
    const declined = await client.callTool({
      ...call, requestState: declinedPreview.requestState, inputResponses: { [key]: { action: "decline" } },
    });
    assert.equal(declined.isError, true);
    assert.equal(declined.structuredContent.code, "INVALID_CONFIRMATION");

    const preview = await client.callTool(call, { allowInputRequired: true });
    assert.equal(preview.resultType, "input_required");
    assert.match(preview.requestState, /^[a-f0-9-]{36}$/);
    const { method, params } = preview.inputRequests[key];
    assert.equal(method, "elicitation/create");
    assert.equal(params.mode, "form");
    assert.match(params.message, /m_remove.*irréversible.*statut.*visionnages.*note.*critique/);
    assert.ok(!JSON.stringify(preview).includes(refractToken));
    assert.ok(!JSON.stringify(preview).includes(httpToken));

    const before = await client.callTool({ name: "get_stats", arguments: {} });
    assert.ok(!before.isError, before.content[0].text);
    const confirmed = {
      ...call, requestState: preview.requestState, inputResponses: { [key]: { action: "accept", content: { confirm: true } } },
    };
    const removed = await client.callTool(confirmed);
    assert.ok(!removed.isError, removed.content[0].text);
    assert.deepEqual(removed.structuredContent, { data: { id, in_library: false } });
    assert.deepEqual(JSON.parse(removed.content[0].text), removed.structuredContent);
    assert.ok(!JSON.stringify(removed).includes(refractToken));
    assert.ok(!JSON.stringify(removed).includes(httpToken));

    const replay = await client.callTool(confirmed);
    assert.equal(replay.isError, true);
    assert.equal(replay.structuredContent.code, "INVALID_CONFIRMATION");
    const after = await client.callTool({ name: "get_stats", arguments: {} });
    assert.ok(!after.isError, after.content[0].text);
  });

test("refuses to start with a shared HTTP and Refract token", async () => {
  await assert.rejects(execFileAsync(process.execPath, ["src/http.js"], {
    cwd: root,
    env: { ...process.env, PORT: "0", REFRACT_TOKEN: httpToken, MCP_HTTP_TOKEN: httpToken },
    timeout: 30000,
  }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /MCP_HTTP_TOKEN.+REFRACT_TOKEN/);
    assert.ok(!error.stderr.includes(httpToken));
    return true;
  });
});

for (const [scenario, args, expected] of [
  ["changes-head", {}, { cursor: "head" }],
  ["changes-reset", { cursor: "expired" }, { code: "SYNC_RESET_REQUIRED", request_id: "changes/request-410", full_sync_required: true }],
]) {
  test(`get_changes is available over Streamable HTTP (${scenario})`, { timeout: 30000 }, async (t) => {
    const { client, endpoint } = await connectServer(t, scenario);
    await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
    assert.ok((await client.listTools()).tools.some(({ name }) => name === "get_changes"));
    const result = await client.callTool({ name: "get_changes", arguments: args });
    assert.equal(Boolean(result.isError), scenario === "changes-reset");
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.deepEqual(result.structuredContent, failed(expected));
  });
}

test("get_changes returns caller-driven pages over Streamable HTTP", { timeout: 30000 }, async (t) => {
  const { client, endpoint } = await connectServer(t, "changes-pages");
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  let cursor = "head";
  for (const limit of [undefined, 10000, 1]) {
    const result = await client.callTool({ name: "get_changes", arguments: { cursor, ...(limit === undefined ? {} : { limit }) } });
    assert.ok(!result.isError, result.content[0]?.text);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    cursor = result.structuredContent.next_cursor;
  }
  assert.equal(cursor, "caught_up");
});

test("create_list refuses shared creation over legacy HTTP and writes both private defaults", { timeout: 30000 }, async (t) => {
  const { client, endpoint } = await connectServer(t, "create-list-legacy-http", { capabilities: { elicitation: { form: {} } } });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  for (const visibility of ["public", "followers"]) {
    const response = await client.callTool({ name: "create_list", arguments: { name: "Partagée", visibility } });
    assert.equal(response.isError, true);
    assert.equal(response.structuredContent.code, "CONFIRMATION_UNAVAILABLE");
  }
  for (const arguments_ of [{ name: "Liste privée" }, { name: "Liste privée explicite", description: null, visibility: "private" }]) {
    const response = await client.callTool({ name: "create_list", arguments: arguments_ });
    assert.ok(!response.isError, response.content[0]?.text);
    assert.equal(response.structuredContent.data.visibility, "private");
  }
  assert.ok(!(await client.callTool({ name: "get_stats", arguments: {} })).isError);
});

test("create_list approves public and followers metadata across modern HTTP requests", { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, "create-list-http", {
    versionNegotiation: { mode: { pin: "2026-07-28" } },
    capabilities: { elicitation: { form: {} } }, inputRequired: { autoFulfill: false },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const key = "confirm_list_creation_sharing";
  const idempotency_key = "12345678-1234-4234-8234-123456789abc";
  const followers = { name: "Sélection du week-end", description: "Films et séries à voir", visibility: "followers", idempotency_key };
  const publicArgs = { name: "Sélection publique", visibility: "public" };
  const preview = async arguments_ => {
    const response = await client.callTool({ name: "create_list", arguments: arguments_ }, { allowInputRequired: true });
    assert.equal(response.resultType, "input_required");
    const { method, params } = response.inputRequests[key];
    assert.equal(method, "elicitation/create");
    assert.equal(params.mode, "form");
    assert.ok(!params.requestedSchema.required?.includes("confirm"));
    assert.match(params.message, /créée vide/);
    assert.match(params.message, arguments_.visibility === "public" ? /visible par tous/ : /visible par vos abonnés/);
    assert.ok(params.message.includes(arguments_.name));
    assert.ok(!JSON.stringify(response).includes(refractToken));
    assert.ok(!JSON.stringify(response).includes(httpToken));
    assert.ok(!JSON.stringify(response).includes(idempotency_key));
    return response.requestState;
  };
  const resume = (arguments_, requestState, response = { action: "accept", content: { confirm: true } }) => client.callTool({
    name: "create_list", arguments: arguments_, requestState, inputResponses: { [key]: response },
  });
  const invalid = async promise => {
    const response = await promise;
    assert.equal(response.isError, true);
    assert.equal(response.structuredContent.code, "INVALID_CONFIRMATION");
  };
  const declined = await preview(followers);
  await invalid(resume(followers, declined, { action: "decline" }));
  await invalid(resume(followers, declined));
  const state = await preview(followers);
  for (const changed of [
    { ...followers, idempotency_key: "22345678-1234-4234-8234-123456789abc" },
    { name: followers.name, description: followers.description, visibility: followers.visibility },
    { ...followers, description: null }, { ...followers, visibility: "public" },
  ]) await invalid(resume(changed, state));
  const publicState = await preview(publicArgs);
  await invalid(resume({ ...publicArgs, description: null }, publicState));
  assert.ok(!(await client.callTool({ name: "get_stats", arguments: {} })).isError);
  for (const [arguments_, requestState] of [[followers, state], [publicArgs, publicState]]) {
    const response = await resume(arguments_, requestState);
    assert.ok(!response.isError, response.content[0]?.text);
    assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
    assert.equal(response.structuredContent.data.visibility, arguments_.visibility);
    assert.equal(response.structuredContent.data.description, arguments_.description ?? null);
    assert.ok(!JSON.stringify(response).includes(refractToken));
    assert.ok(!JSON.stringify(response).includes(idempotency_key));
    await invalid(resume(arguments_, requestState));
  }
  assert.ok(!(await client.callTool({ name: "get_stats", arguments: {} })).isError);
});

test("modify_list_items permits private additions and refuses approval-required operations over legacy HTTP", { timeout: 30000 }, async (t) => {
  const { client, endpoint } = await connectServer(t, "modify-items-http");
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const target = { id: "list_weekend", item_id: "m_a" };
  async function modify(args) {
    const result = await client.callTool({ name: "modify_list_items", arguments: { ...target, ...args } });
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.ok(!JSON.stringify(result).includes(refractToken));
    assert.ok(!JSON.stringify(result).includes(httpToken));
    return result;
  }
  const added = await modify({ action: "add" });
  assert.ok(!added.isError, added.content[0].text);
  assert.equal(added.structuredContent.data.ids.refract, target.item_id);
  for (const action of ["remove", "add"]) {
    const refused = await modify({ action });
    assert.equal(refused.isError, true);
    assert.equal(refused.structuredContent.code, "CONFIRMATION_UNAVAILABLE");
  }
  const after = await client.callTool({ name: "get_stats", arguments: {} });
  assert.ok(!after.isError, after.content[0].text);
});

test("modify_list_items confirms shared additions and removals across modern HTTP requests", { timeout: 30000 }, async (t) => {
  const { client, endpoint } = await connectServer(t, "modify-items-modern-http", {
    versionNegotiation: { mode: { pin: "2026-07-28" } },
    capabilities: { elicitation: { form: {} } },
    inputRequired: { autoFulfill: true },
  });
  const prompts = [];
  client.setRequestHandler("elicitation/create", ({ params }) => {
    assert.equal(params.mode, "form");
    assert.ok(!params.requestedSchema.required?.includes("confirm"));
    prompts.push(params.message);
    return prompts.length === 1 ? { action: "decline" } : { action: "accept", content: { confirm: true } };
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));

  const target = { id: "list_weekend", item_id: "m_a" };
  async function modify(action) {
    const result = await client.callTool({ name: "modify_list_items", arguments: { ...target, action } });
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.ok(!JSON.stringify(result).includes(refractToken));
    assert.ok(!JSON.stringify(result).includes(httpToken));
    return result;
  }

  const refused = await modify("add");
  assert.equal(refused.isError, true);
  assert.equal(refused.structuredContent.code, "INVALID_CONFIRMATION");
  const added = await modify("add");
  assert.ok(!added.isError, added.content[0]?.text);
  assert.equal(added.structuredContent.data.ids.refract, target.item_id);
  const removed = await modify("remove");
  assert.ok(!removed.isError, removed.content[0]?.text);
  assert.deepEqual(removed.structuredContent, { data: { ...target, in_list: false } });
  assert.equal(prompts.length, 3);
  assert.match(prompts[0], /m_a.*list_weekend.*liste est publique/);
  assert.equal(prompts[1], prompts[0]);
  assert.match(prompts[2], /"Le Film".*m_a.*list_weekend.*position/);
  const after = await client.callTool({ name: "get_stats", arguments: {} });
  assert.ok(!after.isError, after.content[0]?.text);
});

test("update_list fails closed for restricted changes over legacy HTTP and writes private directly", { timeout: 30000 }, async (t) => {
  const { client, endpoint } = await connectServer(t, "update-list-legacy-http", { capabilities: { elicitation: { form: {} } } });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  for (const fields of [{ visibility: 'public' }, { visibility: 'followers' }, { description: null }, { description: null, visibility: 'private' }]) {
    const refused = await client.callTool({ name: 'update_list', arguments: { id: 'list_weekend', ...fields } });
    assert.equal(refused.isError, true);
    assert.equal(refused.structuredContent.code, 'CONFIRMATION_UNAVAILABLE');
  }
  const response = await client.callTool({ name: "update_list", arguments: { id: "list_weekend", visibility: "private" } });
  assert.ok(!response.isError, response.content[0]?.text);
  assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
  assert.equal(response.structuredContent.data.id, "list_weekend");
  assert.equal(response.structuredContent.data.name, "Week-end");
  assert.equal(response.structuredContent.data.description, 'À voir');
  assert.equal(response.structuredContent.data.visibility, "private");
  assert.ok(!JSON.stringify(response).includes(refractToken));
  assert.ok(!JSON.stringify(response).includes(httpToken));
  assert.ok(!(await client.callTool({ name: 'get_stats', arguments: {} })).isError);
});

test('update_list binds modern HTTP approvals across requests to exact changes', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'update-list-modern-http', modernApprovalOptions);
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  await exerciseUpdateListApproval(client, refractToken);
});

const watchTargets = [
  { type: 'movie_play', play_id: 'play_absent' },
  { type: 'episode_watch', show_id: 's_a', season: 0, number: 2 },
];

test('remove_watch fails closed over legacy stateless HTTP', { timeout: 30000 }, async (t) => {
  const { client, endpoint } = await connectServer(t, 'remove-watch-legacy-http', {
    capabilities: { elicitation: { form: {} } },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  assert.ok((await client.listTools()).tools.some(tool => tool.name === 'remove_watch'));
  for (const target of watchTargets) {
    const refused = await client.callTool({ name: 'remove_watch', arguments: target });
    assert.equal(refused.isError, true);
    assert.equal(refused.structuredContent.code, 'CONFIRMATION_UNAVAILABLE');
    assert.ok(!JSON.stringify(refused).includes(refractToken));
    assert.ok(!JSON.stringify(refused).includes(httpToken));
    const forged = await client.callTool({ name: 'remove_watch', arguments: { ...target, confirm: true, confirmation_id: 'old' } });
    assert.equal(forged.isError, true);
    assert.match(forged.content[0].text, /invalid arguments|validation error/i);
  }
  const after = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!after.isError, after.content[0]?.text);
});

test('remove_watch confirms across separate authenticated modern HTTP requests and refuses replay', { timeout: 30000 }, async (t) => {
  const { client, endpoint } = await connectServer(t, 'remove-watch-modern-http', {
    versionNegotiation: { mode: { pin: '2026-07-28' } },
    capabilities: { elicitation: { form: {} } },
    inputRequired: { autoFulfill: false },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const key = 'confirm_watch_removal';
  const acceptance = { action: 'accept', content: { confirm: true } };

  const calls = [];
  for (const arguments_ of watchTargets) {
    const call = { name: 'remove_watch', arguments: arguments_ };
    const preview = await client.callTool(call, { allowInputRequired: true });
    assert.equal(preview.resultType, 'input_required');
    assert.match(preview.requestState, /^[a-f0-9-]{36}$/);
    const { method, params } = preview.inputRequests[key];
    assert.equal(method, 'elicitation/create');
    assert.equal(params.mode, 'form');
    assert.ok(!params.requestedSchema.required?.includes("confirm"));
    assert.match(params.message, arguments_.type === 'movie_play'
      ? /play_absent.*film revient à la liste à voir/
      : /"Une Série".*s_a.*épisode 2 de la saison 0 \(numérotation TMDB\).*marqué non vu/);
    calls.push({ ...call, requestState: preview.requestState, inputResponses: { [key]: acceptance } });
  }
  const before = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!before.isError, before.content[0]?.text);

  for (const call of calls) {
    const result = await client.callTool(call);
    assert.ok(!result.isError, result.content[0]?.text);
    assert.deepEqual(result.structuredContent, { data: { ...call.arguments, removed: true } });
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.ok(!JSON.stringify(result).includes(refractToken));
    assert.ok(!JSON.stringify(result).includes(httpToken));
    const replay = await client.callTool(call);
    assert.equal(replay.isError, true);
    assert.equal(replay.structuredContent.code, 'INVALID_CONFIRMATION');
  }
  const after = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!after.isError, after.content[0]?.text);
});

test('reorder_list preserves the README order over HTTP', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'reorder-list-http');
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const result = await client.callTool({ name: 'reorder_list', arguments: { id: 'list_weekend', ids: ['s_z', 'm_a'] } });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(result.structuredContent, { data: { id: 'list_weekend', ids: ['s_z', 'm_a'] } });
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(refractToken));
});

test('delete_list fails closed over legacy stateless HTTP', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'delete-list-legacy-http', {
    capabilities: { elicitation: { form: {} } },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const args = { id: 'list_weekend' };
  const result = await client.callTool({ name: 'delete_list', arguments: args });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.code, 'CONFIRMATION_UNAVAILABLE');
  const forged = await client.callTool({
    name: 'delete_list', arguments: { ...args, confirm: true, confirmation_id: 'old' },
  });
  assert.equal(forged.isError, true);
  assert.match(forged.content[0].text, /invalid arguments|validation error/i);
  const after = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!after.isError, after.content[0]?.text);
});

test('delete_list approves exactly one deletion across authenticated modern HTTP requests', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'delete-list-modern-http', {
    versionNegotiation: { mode: { pin: '2026-07-28' } },
    capabilities: { elicitation: { form: {} } },
    inputRequired: { autoFulfill: false },
  });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const call = { name: 'delete_list', arguments: { id: 'list_weekend' } };
  const key = 'confirm_list_deletion';

  const declinedPreview = await client.callTool(call, { allowInputRequired: true });
  assert.equal(declinedPreview.resultType, 'input_required');
  const declined = await client.callTool({
    ...call, requestState: declinedPreview.requestState, inputResponses: { [key]: { action: 'decline' } },
  });
  assert.equal(declined.isError, true);
  assert.equal(declined.structuredContent.code, 'INVALID_CONFIRMATION');

  const preview = await client.callTool(call, { allowInputRequired: true });
  assert.equal(preview.resultType, 'input_required');
  assert.match(preview.requestState, /^[a-f0-9-]{36}$/);
  const { method, params } = preview.inputRequests[key];
  assert.equal(method, 'elicitation/create');
  assert.equal(params.mode, 'form');
  assert.match(params.message, /^Liste : "Week-end" \(3 entrée\(s\)\), ID list_weekend\. .*toutes ses entrées seront supprimées/);
  assert.ok(!JSON.stringify(preview).includes(refractToken));
  assert.ok(!JSON.stringify(preview).includes(httpToken));

  const approved = { ...call, requestState: preview.requestState, inputResponses: { [key]: { action: 'accept', content: { confirm: true } } } };
  const other = await client.callTool({ ...approved, arguments: { id: 'other' } });
  assert.equal(other.isError, true);
  assert.equal(other.structuredContent.code, 'INVALID_CONFIRMATION');
  const before = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!before.isError, before.content[0]?.text);

  const result = await client.callTool(approved);
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(result.structuredContent, { data: { id: 'list_weekend', deleted: true } });
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  const replay = await client.callTool(approved);
  assert.equal(replay.isError, true);
  assert.equal(replay.structuredContent.code, 'INVALID_CONFIRMATION');
  const after = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.ok(!after.isError, after.content[0]?.text);
});

test('reorder_list demande une confirmation liée à l’ordre sur HTTP moderne', { timeout: 30000 }, async t => {
  const options = { versionNegotiation: { mode: { pin: '2026-07-28' } }, capabilities: { elicitation: { form: {} } }, inputRequired: { autoFulfill: false } };
  const { client, endpoint } = await connectServer(t, 'reorder-list-public', options);
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const args = { id: 'list_weekend', ids: ['s_z', 'm_a'] };
  const preview = await client.callTool({ name: 'reorder_list', arguments: args }, { allowInputRequired: true });
  assert.equal(preview.resultType, 'input_required');
  const result = await client.callTool({ name: 'reorder_list', arguments: args, requestState: preview.requestState, inputResponses: { confirm_list_reorder: { action: 'accept', content: { confirm: true } } } });
  assert.deepEqual(result.structuredContent, { data: args });
});
test('reorder_list refuse une confirmation indisponible sur HTTP legacy stateless', { timeout: 30000 }, async t => {
  const { client, endpoint } = await connectServer(t, 'reorder-list-public', { capabilities: { elicitation: { form: {} } } });
  await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } }));
  const result = await client.callTool({ name: 'reorder_list', arguments: { id: 'list_weekend', ids: ['s_z', 'm_a'] } });
  assert.equal(result.structuredContent.code, 'CONFIRMATION_UNAVAILABLE');
});


test('HTTP limits repeated invalid authentication but still accepts a valid token', { timeout: 30000 }, async t => {
  const server = await connectServer(t, 'search-and-library');
  for (let i = 0; i < 7; i++) {
    const response = await fetch(server.endpoint, { method: 'POST', headers: { authorization: 'Bearer invalid-synthetic-token', 'x-forwarded-for': `192.0.2.${i}` } });
    assert.equal(response.status, i < 5 ? 401 : 429);
    if (i >= 5) assert.ok(Number(response.headers.get('retry-after')) > 0);
  }
  await server.client.connect(new StreamableHTTPClientTransport(server.endpoint, { requestInit: { headers: { authorization } } }));
  assert.ok((await server.client.listTools()).tools.length > 0);
  const afterValid = await fetch(server.endpoint, { method: 'POST', headers: { authorization: 'Bearer invalid-synthetic-token' } });
  assert.equal(afterValid.status, 429);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.match(server.diagnostics, /mcp_http_auth_failure/);
  assert.ok(!server.diagnostics.includes('invalid-synthetic-token'));
  assert.ok(!server.diagnostics.includes('192.0.2.'));
});

test('HTTP rejects short tokens at startup', async () => {
  await assert.rejects(execFileAsync(process.execPath, ['src/http.js'], {
    cwd: root, env: { ...process.env, REFRACT_TOKEN: refractToken, MCP_HTTP_TOKEN: 'short-synthetic-secret', PORT: '0' }, timeout: 30000,
  }), error => { assert.match(error.stderr, /32 caractères/); return true; });
});

test('log_watch exige un formulaire sur HTTP moderne et refuse HTTP legacy avant toute lecture', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'refract-log-http-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const log = join(dir, 'requests.log');
  const call = { name: 'log_watch', arguments: { type: 'movie', id: 'm_ok' } };
  const transport = endpoint => new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { authorization } } });

  const legacy = await connectServer(t, 'preview-ok', { capabilities: { elicitation: { form: {} } } }, { REFRACT_TEST_LOG: log });
  await legacy.client.connect(transport(legacy.endpoint));
  const refused = await legacy.client.callTool(call);
  assert.equal(refused.structuredContent.code, 'CONFIRMATION_UNAVAILABLE');
  assert.match(refused.structuredContent.message, /MCP_CONFIRM_LOG_WATCH=false/);
  await assert.rejects(readFile(log), { code: 'ENOENT' });

  const modern = await connectServer(t, 'preview-ok', {
    versionNegotiation: { mode: { pin: '2026-07-28' } },
    capabilities: { elicitation: { form: {} } },
    inputRequired: { autoFulfill: false },
  }, { REFRACT_TEST_LOG: log });
  await modern.client.connect(transport(modern.endpoint));
  const preview = await modern.client.callTool(call, { allowInputRequired: true });
  assert.match(preview.inputRequests.confirm_watch_log.params.message, /^Titre Refract : "Le Film" \(film, 2022\), ID m_ok\./);
  const result = await modern.client.callTool({
    ...call, requestState: preview.requestState,
    inputResponses: { confirm_watch_log: { action: 'accept', content: { confirm: true } } },
  });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.equal(await readFile(log, 'utf8'), 'GET /library/m_ok\nPOST /history/movies\n');
});
