import assert from "node:assert/strict";

const scenario = process.env.REFRACT_TEST_SCENARIO;
const token = process.env.REFRACT_TOKEN;
let calls = 0;
let rateLimitedAt;
const revisit = {
  run_number: 3, started_at: "2026-10-27T20:41:55Z", start: null, end: null,
  watched_episodes: 0, skipped_episodes: 0, total_episodes: 1,
};

function libraryItem(fields) {
  const timestamp = "2026-10-27T20:41:55.120Z";
  return {
    type: "movie",
    is_anime: false,
    title: null,
    original_title: null,
    year: 2022,
    status: "completed",
    rewatch_count: 0,
    added_at: timestamp,
    updated_at: timestamp,
    progress: null,
    revisit: scenario === "library-filtered" ? revisit : null,
    ...fields,
  };
}

function page(data, next_cursor = null) {
  return Response.json({ data, next_cursor, has_more: next_cursor !== null });
}

function problem(status, code, request_id, headers = {}) {
  return Response.json(
    { type: "about:blank", title: code, status, code, request_id, detail: `Bearer ${token}` },
    { status, headers: { "content-type": "application/problem+json", ...headers } },
  );
}

globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  assert.equal(url.origin + url.pathname, "https://getrefract.app/v1/library");
  assert.equal(options.method, "GET");
  assert.equal(options.redirect, "error");
  assert.ok(new Headers(options.headers).get("authorization") === `Bearer ${token}`);
  assert.equal(url.searchParams.get("limit"), "200");
  const cursor = url.searchParams.get("cursor");
  const expectedParams = { limit: "200" };
  if (cursor !== null) expectedParams.cursor = cursor;
  if (scenario === "library-filtered") {
    Object.assign(expectedParams, { type: "show", status: "completed", anime: "false", revisiting: "true" });
  }
  if (scenario === "search-and-library" && url.searchParams.has("type")) {
    Object.assign(expectedParams, { type: "show", anime: "true" });
    assert.deepEqual([...url.searchParams].sort(), Object.entries(expectedParams).sort());
    assert.equal(cursor, null);
    return page([libraryItem({ ids: { refract: "s_a" }, type: "show", is_anime: true, title: "Un Été Magique" })]);
  }
  calls += 1;
  assert.deepEqual([...url.searchParams].sort(), Object.entries(expectedParams).sort());

  if (scenario === "library" || scenario === "library-filtered" || scenario === "library-page-error") {
    if (cursor === null) {
      const data = [
        libraryItem({ ids: { refract: "s_null" }, title: null, year: null, type: "show",
          added_at: "2026-10-27T20:41:55.1201Z" }),
        libraryItem({ ids: { refract: "s_z" }, title: "Zèbre", year: 2011, type: "show" }),
      ];
      if (scenario === "library") {
        data.push(libraryItem({ ids: { refract: "g_a" }, title: "Game", type: "game" }));
      }
      return page(data, "library_next");
    }

    assert.equal(cursor, "library_next");
    if (scenario === "library-page-error") {
      return problem(403, "INSUFFICIENT_SCOPE", "library/request-403");
    }
    if (scenario === "library-filtered" && calls === 2) {
      return problem(429, "RATE_LIMITED", "library/request-429", { "retry-after": "0" });
    }
    return page([
      libraryItem({
        ids: { refract: "s_a", tmdb: 123, imdb: "tt1234567", tvdb: null },
        title: "Alpha",
        original_title: "Original Alpha",
        type: "show",
        year: 2020,
        rewatch_count: 1,
        progress: { watched_episodes: 1, last_watched: { season: 1, number: 1 }, last_watched_at: null },
        added_at: "2026-10-27T20:41:55.1200Z",
      }),
      libraryItem({ ids: { refract: "s_z2" }, title: "ZEBRE", year: 2011, type: "show",
        added_at: "2026-10-27T20:41:55Z" }),
    ]);
  }

  if (scenario === "scope-error") {
    assert.equal(cursor, null);
    return problem(403, "INSUFFICIENT_SCOPE", "request/test-403");
  }

  if (scenario === "reflected-error") {
    assert.equal(cursor, null);
    return problem(401, "INVALID_TOKEN", `request-${token}`);
  }

  if (scenario === "search" || scenario === "search-and-library") {
    if (calls === 1) {
      assert.equal(cursor, null);
      return page([
        libraryItem({ title: "L’Été dernier", ids: { refract: "m_a", tmdb: 123 } }),
        libraryItem({ title: "Été Game", type: "game", ids: { refract: "g_a" } }),
        libraryItem({ ids: { refract: "m_b" } }),
      ], "empty_page");
    }

    if (calls === 2) {
      assert.equal(cursor, "empty_page");
      rateLimitedAt = performance.now();
      return problem(429, "RATE_LIMITED", "request-test-429", { "retry-after": "1" });
    }

    if (calls === 3) {
      assert.equal(cursor, "empty_page");
      assert.ok(performance.now() - rateLimitedAt >= 990);
      return page([], "last_page");
    }

    assert.equal(calls, 4);
    assert.equal(cursor, "last_page");
    return page([
      libraryItem({
        type: "show",
        is_anime: true,
        original_title: "Un Été Magique",
        ids: { refract: "s_a", tmdb: 456 },
      }),
    ]);
  }

  assert.equal(scenario, "empty");
  assert.equal(calls, 1);
  assert.equal(cursor, null);
  return page([]);
};
