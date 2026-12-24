import { deleteListFetch } from './delete-list-fetch.js';
import { approvalPreviewFetch } from './approval-preview-fetch.js';
import { statusApprovalFetch } from './set-status-fetch.js';
import { reorderListFetch } from './reorder-list-fetch.js';
import { removeRatingFetch } from './remove-rating-fetch.js';
import { removeWatchFetch } from './remove-watch-fetch.js';
import assert from "node:assert/strict";
import { exportFetch } from './export-fetch.js';

const scenario = process.env.REFRACT_TEST_SCENARIO;
const token = process.env.REFRACT_TOKEN;
let calls = 0;
let rateLimitedAt;
let entryId;
let ratingCalls = 0;
let ratingRateLimitedAt;
const timestamp = "2026-10-27T20:41:55.120Z";
const revisit = {
  run_number: 3, started_at: "2026-10-27T20:41:55Z", start: null, end: null,
  watched_episodes: 0, skipped_episodes: 0, total_episodes: 1,
};

function libraryItem(fields) {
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

function animeEntry(id = "s_a") {
  return libraryItem({
    ids: { refract: id, tmdb: 456, imdb: null, tvdb: null },
    type: "show",
    is_anime: true,
    title: "Un Été Magique",
    original_title: "A Magical Summer",
    status: "in_progress",
    rewatch_count: 2,
    progress: { watched_episodes: 2, last_watched: { season: 1, number: 2 }, last_watched_at: timestamp },
    revisit,
  });
}

function showRating(id, value) {
  const { type, is_anime, ids, title, original_title, year } = animeEntry(id);
  return {
    target: "show", work: { type, is_anime, ids, title, original_title, year }, value,
    episode: null, completed_on: null, rated_at: timestamp, updated_at: timestamp,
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

function libraryEntry(url) {
  assert.equal(url.search, "");
  const id = url.pathname.slice("/v1/library/".length);
  if (entryId === "m_missing") assert.equal(ratingCalls, 0);
  entryId = id;
  ratingCalls = 0;
  if (id === "s_a") return Response.json(animeEntry());
  assert.equal(scenario, "library-entry");
  assert.ok(["m_unrated", "m_missing", "m_denied", "s_malformed_rating"].includes(id));
  if (id === "m_missing") return problem(404, "NOT_FOUND", "entry/request-404");
  if (id === "s_malformed_rating") return Response.json(animeEntry(id));
  return Response.json(libraryItem({
    ids: { refract: id, tmdb: null, imdb: null, tvdb: null }, title: "Le Film",
  }));
}

function libraryEntryRatings(url) {
  ratingCalls += 1;
  const target = entryId?.startsWith("s_") ? "show" : "movie";
  const expectedParams = { limit: "200", target };
  if (entryId === "s_a" && scenario === "library-entry" && ratingCalls > 1) {
    expectedParams.cursor = "ratings_next";
  }
  assert.deepEqual([...url.searchParams].sort(), Object.entries(expectedParams).sort());

  if (entryId === "s_malformed_rating") return page([showRating(entryId, 11)]);
  if (entryId === "m_unrated") return page([]);
  if (entryId === "m_denied") return problem(403, "INSUFFICIENT_SCOPE", "ratings/request-403");

  assert.equal(entryId, "s_a");
  if (scenario === "search-and-library") return page([showRating(entryId, 9)]);
  if (ratingCalls === 1) return page([showRating("s_other", 5)], "ratings_next");
  if (ratingCalls === 2) {
    ratingRateLimitedAt = performance.now();
    return problem(429, "RATE_LIMITED", "ratings/request-429", { "retry-after": "1" });
  }
  assert.equal(ratingCalls, 3);
  assert.ok(performance.now() - ratingRateLimitedAt >= 990);
  return page([showRating(entryId, 9)]);
}

const historyMovie = {
  type: "movie", is_anime: false, ids: { refract: "m_a", tmdb: 123, imdb: null, tvdb: null },
  title: "L’Été dernier", original_title: null, year: 2022,
};
const historyShow = showRating("s_a", 9).work;
const episodeRating = {
  target: "episode", value: 10, work: null,
  episode: { show_tmdb_id: 456, season: 1, number: 2, episode_tmdb_id: null },
  completed_on: { local: "2026-10-25", tz: null },
  rated_at: "2026-10-26T20:41:55.120Z", updated_at: timestamp,
};
const movieRating = { ...showRating("s_a", 7), target: "movie", work: historyMovie };
const animeRating = showRating("s_a", 9);
const seriesRating = {
  ...animeRating,
  value: 1,
  work: {
    ...animeRating.work,
    ids: { refract: "s_series", tmdb: 654, imdb: null, tvdb: null },
    is_anime: false, title: "Série du soir", original_title: null,
  },
};

const seriesUpNext = {
  show: seriesRating.work,
  status: "up_to_date",
  next_episode: {
    season: 2, number: 1, episode_tmdb_id: 790, name: "After Hours", aired: false,
    is_season_premiere: true, is_season_finale: false, is_mid_season_finale: false,
  },
  aired_episodes: 8,
  remaining_episodes: 0,
  revisit: null,
  last_watched_at: timestamp,
};
const animeUpNext = {
  show: animeRating.work,
  status: "completed",
  next_episode: {
    season: 1, number: 1, episode_tmdb_id: null, name: null, aired: true,
    is_season_premiere: true, is_season_finale: true, is_mid_season_finale: false,
  },
  aired_episodes: 1,
  remaining_episodes: 1,
  revisit,
  last_watched_at: null,
};
const caughtUpSeries = {
  ...seriesUpNext,
  show: { ...seriesUpNext.show, ids: { refract: "s_caught_up", tmdb: 591, imdb: null, tvdb: null } },
  next_episode: null,
};
const plannedSeries = libraryItem({ ...seriesRating.work, status: "planned" });
const laterPlannedSeries = libraryItem({
  ...seriesRating.work,
  ids: { refract: "s_later", tmdb: 591, imdb: null, tvdb: null },
  title: "Chroniques du matin",
  status: "planned",
  updated_at: "2026-10-28T20:41:55.120Z",
});
let watchlistCalls = 0;
let watchlistRateLimitedAt;

function watchlist(url, options, headers) {
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  assert.equal(headers.has("idempotency-key"), false);
  watchlistCalls += 1;
  const expectedParams = { limit: "200" };
  if (scenario === "watchlist-paginated" || scenario === "search-and-library") {
    Object.assign(expectedParams, { type: "show", anime: "false" });
  }
  if (scenario === "watchlist-anime") expectedParams.anime = "true";
  if (watchlistCalls > 1) expectedParams.cursor = "watchlist_next";
  assert.deepEqual([...url.searchParams].sort(), Object.entries(expectedParams).sort());

  if (watchlistCalls === 1) {
    if (scenario === "watchlist-empty") return page([]);
    if (scenario === "watchlist-anime") return page([{ ...animeEntry(), status: "planned" }]);
    if (scenario === "search-and-library") return page([plannedSeries]);
    return page([
      plannedSeries,
      libraryItem({ ...seriesRating.work, ids: { refract: "s_completed", tmdb: 655, imdb: null, tvdb: null } }),
      { type: "game", status: "planned", ids: { refract: "g_game" } },
    ], "watchlist_next");
  }

  if (watchlistCalls === 2) {
    if (scenario === "watchlist-scope-error") return problem(403, "INSUFFICIENT_SCOPE", "watchlist/request-403");
    if (scenario === "watchlist-too-many-items") return page(Array(201).fill(laterPlannedSeries));
    if (scenario === "watchlist-reflected-token") return page([{ ...laterPlannedSeries, title: token }]);
    assert.equal(scenario, "watchlist-paginated");
    watchlistRateLimitedAt = performance.now();
    return problem(429, "RATE_LIMITED", "watchlist/request-429", { "retry-after": "1" });
  }

  assert.equal(scenario, "watchlist-paginated");
  assert.equal(watchlistCalls, 3);
  assert.ok(performance.now() - watchlistRateLimitedAt >= 990);
  return page([laterPlannedSeries]);
}

let upNextCalls = 0;
let upNextRateLimitedAt;

function upNext(url, options, headers) {
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  assert.equal(headers.has("idempotency-key"), false);
  const cursor = url.searchParams.get("cursor");
  const expectedParams = { limit: "50" };
  if (cursor !== null) expectedParams.cursor = cursor;
  assert.deepEqual([...url.searchParams].sort(), Object.entries(expectedParams).sort());

  upNextCalls += 1;
  if (upNextCalls === 1) {
    assert.equal(cursor, null);
    if (scenario === "up-next-empty") return page([]);
    if (scenario === "search-and-library") return page([seriesUpNext]);
    return page([seriesUpNext, { ...seriesUpNext, show: { ...historyMovie, type: "game" } }], "up_next_empty");
  }
  if (upNextCalls === 2) {
    assert.equal(cursor, "up_next_empty");
    if (scenario === "up-next-scope-error") return problem(403, "INSUFFICIENT_SCOPE", "up-next/request-403");
    if (scenario === "up-next-repeated-cursor") return page([], cursor);
    if (scenario === "up-next-too-many-items") return page(Array(51).fill(animeUpNext));
    if (scenario === "up-next-reflected-token") {
      return page([{ ...animeUpNext, show: { ...animeUpNext.show, title: token } }]);
    }
    assert.equal(scenario, "up-next-paginated");
    upNextRateLimitedAt = performance.now();
    return problem(429, "RATE_LIMITED", "up-next/request-429", { "retry-after": "1" });
  }
  if (upNextCalls === 3) {
    assert.equal(cursor, "up_next_empty");
    assert.ok(performance.now() - upNextRateLimitedAt >= 990);
    return page([], "up_next_last");
  }
  assert.equal(upNextCalls, 4);
  assert.equal(cursor, "up_next_last");
  return page([animeUpNext, caughtUpSeries]);
}

const ratingWrites = new Set();
let pendingRatingRetry;
const ratingApprovalPlans = {
  "set-rating-legacy": [["/v1/ratings/movies/m_a", { value: 7, visibility: "private" }], []],
  "set-rating-modern-stdio": [[], ["/v1/ratings/episodes/s_a/0/2", { value: 8, visibility: "public" }], []],
  "set-rating-modern-http": [[],
    ["/v1/ratings/episodes/s_a/0/2", { value: 8, visibility: "public" }],
    ["/v1/ratings/shows/s_a", { value: 9, visibility: "followers" }], []],
};
let ratingApprovalCalls = 0;
let ratingApprovalFailure;

function ratingApprovalRequest(url, options, headers) {
  try {
    if (ratingApprovalFailure) throw ratingApprovalFailure;
    const [path, body] = ratingApprovalPlans[scenario][ratingApprovalCalls++];
    if (!path) return stats(url, options);
    assert.equal(url.pathname, path);
    return setRating(url, options, headers, body);
  } catch (error) {
    ratingApprovalFailure = error;
    throw error;
  }
}

function setRating(url, options, headers, approvedBody) {
  assert.equal(options.method, "PUT");
  assert.equal(url.search, "");
  assert.equal(headers.get("content-type"), "application/json");
  assert.equal(headers.get("accept"), "application/json, application/problem+json");
  assert.equal(headers.has("idempotency-key"), false);
  const body = JSON.parse(options.body);

  if (scenario === "set-rating-errors") {
    assert.deepEqual(body, { value: 7, visibility: "private" });
    const errors = {
      "/v1/ratings/movies/m_conflict": [409, "CONFLICT", "set-rating/request-409"],
      "/v1/ratings/movies/m_denied": [403, "INSUFFICIENT_SCOPE", "set-rating/request-403"],
      "/v1/ratings/movies/m_rate_limit": [429, "RATE_LIMITED", "set-rating/request-429", { "retry-after": "120" }],
    };
    if (url.pathname === "/v1/ratings/movies/m_a") {
      return Response.json({
        ...movieRating, work: { ...historyMovie, ids: { ...historyMovie.ids, refract: "m_other" } },
      });
    }
    if (url.pathname === "/v1/ratings/movies/m_bad_value") {
      return Response.json({ ...movieRating, value: 8 });
    }
    if (url.pathname === "/v1/ratings/episodes/s_a/0/2") {
      return Response.json({ ...episodeRating, value: body.value });
    }
    if (url.pathname === "/v1/ratings/movies/m_incomplete") {
      return Response.json({ target: "movie", value: body.value });
    }
    assert.ok(errors[url.pathname]);
    return problem(...errors[url.pathname]);
  }

  assert.ok(approvedBody || ["set-rating", "search-and-library"].includes(scenario));
  const written = ratingWrites.has(url.pathname);
  const specialRating = { ...episodeRating, episode: { ...episodeRating.episode, season: 0 }, completed_on: null };
  const current = {
    "/v1/ratings/movies/m_a": [movieRating, { value: 7, visibility: "private" }, { value: 10, visibility: "public" }],
    "/v1/ratings/shows/s_a": [animeRating, { value: 9, visibility: "followers" }, { value: 1, visibility: "private" }],
    "/v1/ratings/episodes/s_a/0/2": [specialRating, { value: 8, visibility: "private" }, { value: 10, visibility: "private" }],
  }[url.pathname];
  assert.ok(current);
  const [rating, createBody, updateBody] = current;
  assert.deepEqual(body, approvedBody ?? (written ? updateBody : createBody));

  if (scenario === "set-rating" && url.pathname === "/v1/ratings/movies/m_a" && !written) {
    const request = [url.href, options.method, [...headers], options.body];
    if (!pendingRatingRetry) {
      pendingRatingRetry = { request, at: performance.now() };
      return problem(429, "RATE_LIMITED", "set-rating/retry-429", { "retry-after": "1" });
    }
    assert.deepEqual(request, pendingRatingRetry.request);
    assert.ok(performance.now() - pendingRatingRetry.at >= 990);
  }

  ratingWrites.add(url.pathname);
  return Response.json({ ...rating, value: body.value }, { status: written ? 200 : 201 });
}

const statusWrites = new Map();
let pendingStatusRetry;

function setStatus(url, options, headers) {
  assert.ok(["set-status", "set-status-errors", "search-and-library"].includes(scenario));
  if (scenario === "set-status" && options.method === "GET") {
    assert.equal(url.pathname, "/v1/library/m_a");
    assert.equal(options.body, undefined);
    return Response.json(libraryItem(historyMovie));
  }
  assert.equal(options.method, "PUT");
  assert.equal(url.search, "");
  assert.equal(headers.get("content-type"), "application/json");
  assert.equal(headers.get("accept"), "application/json, application/problem+json");
  assert.equal(headers.has("idempotency-key"), false);
  const { pathname } = url;
  const body = JSON.parse(options.body);

  if (scenario === "set-status-errors") {
    if (pathname === "/v1/library/m_a") {
      assert.deepEqual(body, { status: "up_to_date" });
      return problem(422, "WRITE_REFUSED", "set-status/request-422");
    }

    assert.deepEqual(body, { status: "planned" });
    const errors = {
      "/v1/library/m_denied": [403, "INSUFFICIENT_SCOPE", "set-status/request-403"],
      "/v1/library/m_missing": [404, "NOT_FOUND", "set-status/request-404"],
      "/v1/library/m_conflict": [409, "CONFLICT", "set-status/request-409"],
      "/v1/library/m_rate_limit": [429, "RATE_LIMITED", "set-status/request-429", { "retry-after": "120" }],
    };
    if (errors[pathname]) return problem(...errors[pathname]);
    if (pathname === "/v1/library/m_wrong_id") {
      return Response.json(libraryItem({ ...historyMovie, status: "planned" }));
    }
    if (pathname === "/v1/library/m_wrong_status") {
      return Response.json(libraryItem({ ...historyMovie, ids: { ...historyMovie.ids, refract: "m_wrong_status" } }));
    }
    assert.fail(`Unexpected status error fixture: ${pathname}`);
  }

  const previous = statusWrites.get(pathname);
  const movie = pathname === "/v1/library/m_a";
  assert.ok(movie || pathname === "/v1/library/s_a");
  const status = movie ? (previous ? "completed" : "planned") : "up_to_date";
  assert.deepEqual(body, { status });
  if (scenario === "set-status" && movie && previous === "planned") {
    const request = [url.href, options.method, [...headers], options.body];
    if (pendingStatusRetry === undefined) {
      pendingStatusRetry = { request, at: performance.now() };
      return problem(429, "RATE_LIMITED", "set-status/retry-429", { "retry-after": "1" });
    }
    assert.deepEqual(request, pendingStatusRetry.request);
    assert.ok(performance.now() - pendingStatusRetry.at >= 990);
  }

  statusWrites.set(pathname, status);
  const item = movie ? libraryItem(historyMovie) : animeEntry();
  return Response.json({ ...item, status }, { status: previous ? 200 : 201 });
}

const watchlistWrites = new Set();
let watchlistFetchCalls = 0;
let watchlistWriteRateLimitedAt;
let watchlistTime = Date.now();
if (scenario === "set-watchlist-continuations") Date.now = () => watchlistTime;

function setWatchlist(url, options, headers) {
  const { pathname } = url;
  const id = pathname.slice("/v1/watchlist/".length);
  assert.match(pathname, /^\/v1\/watchlist\/[A-Za-z0-9_-]{1,64}$/);
  assert.equal(url.search, "");
  assert.equal(url.hash, "");
  assert.equal(options.body, undefined);
  assert.deepEqual([...headers], [
    ["accept", "application/json, application/problem+json"],
    ["authorization", `Bearer ${token}`],
  ]);
  const item = libraryItem({ ids: { refract: id, tmdb: null, imdb: null, tvdb: null }, status: "planned" });

  if (scenario === "set-watchlist-persistent") {
    assert.equal(watchlistFetchCalls, 1);
    assert.deepEqual([options.method, id], ["DELETE", "m_watchlist"]);
    return new Response(null, { status: 204 });
  }

  if (scenario === "set-watchlist-validation") {
    // The boundary writes also check that the invalid calls and previews made no fetch.
    assert.equal(options.method, "PUT");
    assert.equal(id, ["A", "A_0-".repeat(16)][watchlistFetchCalls - 1]);
    return Response.json(item, { status: 201 });
  }

  if (scenario === "set-watchlist-continuations") {
    const expected = [["PUT", "A"], ["DELETE", "m_watchlist"], ["PUT", "A"]];
    assert.deepEqual([options.method, id], expected[watchlistFetchCalls - 1]);
    if (options.method === "DELETE") return new Response(null, { status: 204 });
    watchlistTime += 10 * 60 * 1000;
    return Response.json(item, { status: 201 });
  }

  if (scenario === "set-watchlist-errors") {
    if (id === "m_conflict" && options.method === "PUT") {
      return problem(409, "IN_LIBRARY", "set-watchlist/add-409");
    }
    if (id === "m_conflict" && options.method === "DELETE") {
      return problem(409, "IN_LIBRARY", "set-watchlist/remove-409");
    }
    if (id === "m_wrong_id" && options.method === "PUT") {
      return Response.json({ ...item, ids: { ...item.ids, refract: "m_other" } });
    }
    if (id === "m_wrong_status" && options.method === "PUT") {
      return Response.json({ ...item, status: "completed" });
    }
    if (id === "m_wrong_delete_status" && options.method === "DELETE") {
      return Response.json(item);
    }
    assert.fail(`Unexpected watchlist error fixture: ${options.method} ${pathname}`);
  }

  assert.ok(["set-watchlist", "search-and-library"].includes(scenario));
  assert.equal(id, "m_watchlist");
  if (scenario === "set-watchlist") {
    const expectedMethods = ["PUT", "PUT", "PUT", "DELETE", "DELETE", "PUT"];
    assert.equal(options.method, expectedMethods[watchlistFetchCalls - 1]);
    if (watchlistFetchCalls === 1) {
      watchlistWriteRateLimitedAt = performance.now();
      return problem(429, "RATE_LIMITED", "set-watchlist/retry-429", { "retry-after": "1" });
    }
    if (watchlistFetchCalls === 2) {
      assert.ok(performance.now() - watchlistWriteRateLimitedAt >= 990);
    }
  }
  if (options.method === "PUT") {
    const existed = watchlistWrites.has(id);
    watchlistWrites.add(id);
    return Response.json(item, { status: existed ? 200 : 201 });
  }
  assert.equal(options.method, "DELETE");
  watchlistWrites.delete(id);
  return new Response(null, { status: 204 });
}

const removalCheckpoint = ["GET", "/v1/stats"];
const removalRead = (id = 'm_remove', state) => ['GET', `/v1/library/${id}`, state];
const removalWrite = (id = 'm_remove', state) => ['DELETE', `/v1/library/${id}`, state];
const removalRound = (id, deleteState) => [removalRead(id), removalRead(id), removalWrite(id, deleteState)];
const removalExpected = {
  "remove-from-library-validation": [removalRead('A_0-'.repeat(16)), removalCheckpoint],
  "remove-from-library-confirmation": [
    removalRead(), removalCheckpoint,
    removalRead(), removalRead('m_remove', 'reordered'), removalWrite('m_remove', 'limited'),
    removalRead('m_remove', 'delayed'), removalWrite(),
    removalRead('m_absent', 'absent'), removalRead('m_absent', 'absent'), removalWrite('m_absent'), removalCheckpoint,
  ],
  "remove-from-library-errors": [
    ...removalRound('m_scope', 'scope'), ...removalRound('m_conflict', 'conflict'),
    ...removalRound('m_wrong_status', 'wrong_status'),
    removalRead('m_unavailable', 'unavailable'), removalRead('m_wrong_id', 'wrong_id'),
    removalRead('m_secret', 'secret'), removalRead('m_resume_error'), removalRead('m_resume_error', 'unavailable'),
    removalCheckpoint,
  ],
  "remove-from-library-continuations": [
    ...Array.from({ length: 5 }, () => removalRead()), removalCheckpoint,
    removalRead(), removalWrite(), removalCheckpoint,
  ],
  "remove-from-library-stale": [
    removalRead(), removalRead('m_remove', 'changed_status'),
    removalRead('m_absent', 'absent'), removalRead('m_absent'),
    removalRead('m_lost'), removalRead('m_lost', 'absent'),
    removalRead('s_progress', 'series'), removalRead('s_progress', 'changed_progress'),
    removalRead('m_retry'), removalRead('m_retry'), removalWrite('m_retry', 'limited'),
    removalRead('m_retry', 'delayed_change'), removalCheckpoint,
  ],
  "remove-from-library-expiry": [removalRead(), removalCheckpoint, ...removalRound(), removalCheckpoint],
  "remove-from-library-limit": [
    ...Array.from({ length: 257 }, () => removalRead()), removalRead(), removalWrite(), removalCheckpoint,
  ],
  "remove-from-library-http": [
    removalRead(), removalRead(), removalCheckpoint, removalRead(), removalWrite(), removalCheckpoint,
  ],
  "remove-from-library-legacy-http": [removalCheckpoint],
  "remove-from-library-persistent-preview": [removalRead()],
  "remove-from-library-persistent-resume": [removalRead(), removalWrite()],
  "remove-from-library-persistent-stale": [removalRead('m_remove', 'changed_status')],
}[scenario];
let removalFetches = 0;
let removalFixtureError;
let removalRateLimitedAt;
let removalTime = Date.now();
if (scenario === "remove-from-library-expiry") Date.now = () => removalTime;

function removeFromLibrary(input, options) {
  try {
    // Keep failed fixture assertions visible even if the server catches the fetch error.
    if (removalFixtureError) throw removalFixtureError;
    const request = removalFetches++;
    const url = new URL(input);
    const headers = new Headers(options.headers);
    const [method, path, state] = removalExpected[request];
    assert.deepEqual([options.method, url.pathname], [method, path]);
    assert.equal(url.origin, "https://getrefract.app");
    assert.equal(url.search, "");
    assert.equal(url.hash, "");
    assert.equal(options.redirect, "error");
    if (path === '/v1/stats') {
      if (scenario === "remove-from-library-expiry") removalTime += 10 * 60 * 1000;
      return stats(url, options);
    }

    assert.equal(options.body, undefined);
    assert.deepEqual([...headers], [
      ["accept", "application/json, application/problem+json"],
      ["authorization", `Bearer ${token}`],
    ]);

    if (state === 'delayed' || state === 'delayed_change') {
      assert.ok(performance.now() - removalRateLimitedAt >= 990);
    }
    if (method === 'GET') {
      const id = path.slice('/v1/library/'.length);
      if (state === 'absent') return problem(404, 'NOT_FOUND', 'remove-from-library/read-404');
      if (state === 'unavailable') return problem(500, 'SERVER_ERROR', 'remove-from-library/read-500');
      if (state === 'series' || state === 'changed_progress') {
        const entry = animeEntry(id);
        if (state === 'changed_progress') entry.progress.watched_episodes++;
        return Response.json(entry);
      }
      const entry = libraryItem({
        ids: { refract: state === 'wrong_id' ? 'm_other' : id, tmdb: 27, imdb: null, tvdb: null },
        title: state === 'secret' ? token : `Le Film\n\u202e${'A'.repeat(125)}`,
      });
      if (state === 'changed_status' || state === 'delayed_change') entry.status = 'planned';
      if (state === 'reordered') {
        entry.ids = Object.fromEntries(Object.entries(entry.ids).reverse());
        return Response.json(Object.fromEntries(Object.entries(entry).reverse()));
      }
      return Response.json(entry);
    }

    if (state === 'limited') {
      removalRateLimitedAt = performance.now();
      return problem(429, 'RATE_LIMITED', 'remove-from-library/retry-429', { 'retry-after': '1' });
    }
    if (state === 'scope') {
      return problem(403, "INSUFFICIENT_SCOPE", "remove-from-library/403");
    }
    if (state === 'conflict') {
      return problem(409, "CONFLICT", "remove-from-library/409");
    }
    if (state === 'wrong_status') return Response.json({});
    return new Response(null, { status: 204 });
  } catch (error) {
    removalFixtureError = error;
    throw error;
  }
}

function personalRatings(url) {
  const expectedParams = { limit: "200" };
  if (scenario === "ratings-filtered" || scenario === "search-and-library") {
    expectedParams.target = "episode";
  }
  const cursor = url.searchParams.get("cursor");
  if (cursor !== null) expectedParams.cursor = cursor;
  assert.deepEqual([...url.searchParams].sort(), Object.entries(expectedParams).sort());

  if (scenario === "search-and-library") {
    assert.equal(cursor, null);
    return page([episodeRating]);
  }
  ratingCalls += 1;
  if (ratingCalls === 1) {
    assert.equal(cursor, null);
    if (scenario === "ratings-empty") return page([]);
    return page([episodeRating, movieRating, { target: "game" }], "ratings_empty");
  }
  if (ratingCalls === 2) {
    assert.equal(cursor, "ratings_empty");
    if (scenario === "ratings-scope-error") {
      return problem(403, "INSUFFICIENT_SCOPE", "ratings/request-403");
    }
    if (scenario === "ratings-invalid-value") return page([{ ...animeRating, value: 11 }]);
    if (scenario === "ratings-filtered") {
      ratingRateLimitedAt = performance.now();
      return problem(429, "RATE_LIMITED", "ratings/request-429", { "retry-after": "1" });
    }
    return page([], "ratings_last");
  }
  if (scenario === "ratings-filtered" && ratingCalls === 3) {
    assert.equal(cursor, "ratings_empty");
    assert.ok(performance.now() - ratingRateLimitedAt >= 990);
    return page([], "ratings_last");
  }
  assert.equal(ratingCalls, scenario === "ratings-filtered" ? 4 : 3);
  assert.equal(cursor, "ratings_last");
  return page([animeRating, { target: "season" }, seriesRating, {
    ...episodeRating, value: 8, episode: null, completed_on: null,
  }]);
}

const firstPlay = {
  id: "play_first", movie: historyMovie, kind: "first_watch",
  watched_at: { local: "2026-10-25", tz: null },
};
const replay = {
  id: "play_rewatch", movie: historyMovie, kind: "rewatch",
  watched_at: { local: "2026-10-26T23:40:00-04:00", tz: "America/New_York" },
};
const episodeWatch = {
  show: historyShow, episode: { season: 1, number: 2 }, episode_tmdb_id: 789,
  watched_at: { local: "2026-10-26T00:15:00+09:00", tz: "Asia/Tokyo" },
  rewatch_count: 3, is_special: false, runtime_minutes: 24,
};
const emptyHistoryCalls = new Set();
const firstWatchDate = "2026-10-25T18:30:00+02:00";
const rewatchDate = "2026-10-26T23:40:00-04:00";
const replayKey = "8E03978E-40D5-43E8-BC93-6894A57F9324";
const usedMovieKeys = new Set();
let pendingMovieRetry;
let explicitMovieBody;
let specialWatch;
let recoveryMovieRequest;

function logWatch(url, options, headers) {
  assert.ok(["log-watch", "log-watch-keys", "log-watch-errors", "log-watch-recovery", "search-and-library"].includes(scenario));
  assert.equal(url.search, "");
  assert.equal(headers.get("content-type"), "application/json");
  assert.equal(headers.get("accept"), "application/json, application/problem+json");
  const body = JSON.parse(options.body);

  if (options.method === "PUT") {
    assert.equal(url.pathname, "/v1/history/episodes/s_a/0/2");
    assert.equal(headers.has("idempotency-key"), false);
    if (specialWatch) {
      assert.deepEqual(body, { watched_at: rewatchDate });
      return Response.json(specialWatch);
    }
    assert.deepEqual(body, {});
    specialWatch = { ...episodeWatch, episode: { season: 0, number: 2 }, rewatch_count: 0, is_special: true };
    return Response.json(specialWatch, { status: 201 });
  }

  assert.equal(options.method, "POST");
  assert.equal(url.pathname, "/v1/history/movies");
  const key = headers.get("idempotency-key");
  assert.match(key ?? "", /^"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"$/i);
  const watched = { result: "watched", play: firstPlay };

  if (scenario === "log-watch-recovery") {
    if (!recoveryMovieRequest) {
      recoveryMovieRequest = { key, body: options.body };
      throw new Error('simulated network error');
    }
    assert.deepEqual({ key, body: options.body }, recoveryMovieRequest);
    return Response.json({ result: "duplicate", play: null }, { status: 201 });
  }

  if (scenario === "log-watch-errors") {
    assert.deepEqual(body, { movie_id: body.movie_id });
    if (body.movie_id === "m_rate_limit") {
      return problem(429, "RATE_LIMITED", "watch/request-429", { "retry-after": "120" });
    }
    if (body.movie_id === "m_reflected_error") {
      return problem(403, "INSUFFICIENT_SCOPE", `request-${token}-${JSON.parse(key).toLowerCase()}`);
    }
    if (body.movie_id === "m_reflected_token" || body.movie_id === "m_reflected_key") {
      const reflected = body.movie_id === "m_reflected_token" ? token : JSON.parse(key).toLowerCase();
      return Response.json({
        ...watched, play: { ...firstPlay, id: reflected, movie: { ...historyMovie, ids: { refract: body.movie_id } } },
      }, { status: 201 });
    }
    assert.equal(body.movie_id, "m_a");
    return Response.json({ ...watched, play: { ...firstPlay, movie: { ...historyMovie, type: "show" } } }, { status: 201 });
  }

  if (scenario === "log-watch-keys") {
    assert.equal(key, JSON.stringify(replayKey));
    if (explicitMovieBody === undefined) {
      assert.deepEqual(body, { movie_id: "m_a" });
      explicitMovieBody = options.body;
      return Response.json(watched, { status: 201 });
    }
    if (options.body === explicitMovieBody) {
      return Response.json(watched, { status: 201, headers: { "idempotent-replayed": "true" } });
    }
    assert.deepEqual(body, { movie_id: "m_a", watched_at: rewatchDate });
    return problem(422, "IDEMPOTENCY_KEY_MISMATCH", "watch/request-422");
  }

  if (usedMovieKeys.size === 0) {
    assert.deepEqual(body, { movie_id: "m_a", watched_at: firstWatchDate });
    if (scenario === "log-watch") {
      if (!pendingMovieRetry) {
        pendingMovieRetry = { key, body: options.body, receivedAt: performance.now() };
        return problem(429, "RATE_LIMITED", "watch/request-retry", { "retry-after": "1" });
      }
      assert.equal(key, pendingMovieRetry.key);
      assert.equal(options.body, pendingMovieRetry.body);
      assert.ok(performance.now() - pendingMovieRetry.receivedAt >= 990);
    }
    usedMovieKeys.add(key);
    return Response.json({ ...watched, play: { ...firstPlay, watched_at: { local: firstWatchDate, tz: null } } }, { status: 201 });
  }

  assert.ok(!usedMovieKeys.has(key));
  usedMovieKeys.add(key);
  if (usedMovieKeys.size === 2) {
    assert.deepEqual(body, { movie_id: "m_a", watched_at: rewatchDate });
    return Response.json({ result: "rewatched", play: replay }, { status: 201 });
  }
  assert.equal(usedMovieKeys.size, 3);
  assert.deepEqual(body, { movie_id: "m_a", watched_at: "2026-10-26T23:50:00-04:00" });
  return Response.json({ result: "duplicate", play: null });
}

let analyticsRetry = false;

function history(url, collection) {
  assert.ok(["history", "history-empty", "history-scope-error", "history-invalid-page",
    "search-and-library", "analytics-anime", "analytics-movie", "analytics-show",
    "analytics-retry", "analytics-reflected", "analytics-invalid-date"].includes(scenario));
  const cursor = url.searchParams.get("cursor");
  const expectedParams = { limit: "200" };
  if (cursor !== null) expectedParams.cursor = cursor;
  assert.deepEqual([...url.searchParams].sort(), Object.entries(expectedParams).sort());

  if (scenario === "analytics-movie") assert.equal(collection, "movies");
  if (scenario === "analytics-show") {
    assert.equal(collection, "episodes");
    assert.equal(cursor, null);
    return page([{ ...episodeWatch, show: { ...historyShow, is_anime: false } }]);
  }
  if (collection === "movies" && scenario === "analytics-anime") {
    if (cursor === null) {
      return page([{ ...firstPlay, movie: { ...historyMovie, is_anime: true } }], "movies_empty");
    }
    if (cursor === "movies_last") {
      return page([replay, {
        ...firstPlay, id: "anime_film", movie: { ...historyMovie, is_anime: true },
        watched_at: { local: "2025-11-15", tz: null },
      }]);
    }
  }
  if (collection === "movies" && scenario === "analytics-retry") {
    if (cursor === "movies_empty") assert.equal(analyticsRetry, false);
    if (cursor === "movies_last" && !analyticsRetry) {
      analyticsRetry = true;
      return problem(429, "RATE_LIMITED", "analytics/request-retry", { "retry-after": "0" });
    }
  }
  if (collection === "episodes" && cursor === "episodes_last") {
    if (scenario === "analytics-reflected") {
      return page([{ ...episodeWatch, show: { ...historyShow, title: token } }]);
    }
    if (scenario === "analytics-invalid-date") {
      return page([{ ...episodeWatch, watched_at: { local: "2026-04-31", tz: null } }]);
    }
  }

  if (scenario === "history-empty") {
    assert.equal(cursor, null);
    assert.ok(!emptyHistoryCalls.has(collection));
    emptyHistoryCalls.add(collection);
    return page([]);
  }
  if (collection === "movies") {
    if (cursor === null) return page([firstPlay], "movies_empty");
    if (cursor === "movies_empty") return page([], "movies_last");
    assert.equal(cursor, "movies_last");
    return page([replay, { ...replay, id: "play_undated", watched_at: null }]);
  }

  if (cursor === null) return page([episodeWatch], "episodes_last");
  assert.equal(cursor, "episodes_last");
  if (scenario === "history-scope-error") {
    return problem(403, "INSUFFICIENT_SCOPE", "history/request-403");
  }
  if (scenario === "history-invalid-page") {
    return Response.json({ data: [], next_cursor: "episodes_last", has_more: true });
  }
  return page([{
    ...episodeWatch,
    episode: { season: 1, number: 3 },
    episode_tmdb_id: 790,
    watched_at: { local: "2026-10-27", tz: null },
    rewatch_count: 0,
  }]);
}

function stats(url, options) {
  assert.equal(url.href, "https://getrefract.app/v1/stats");
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  calls += 1;
  if (scenario === "stats-retry" && calls === 1) return problem(429, "RATE_LIMITED", "stats/retry", { "retry-after": "0" });
  if (scenario === "stats-rate-limited") return problem(429, "RATE_LIMITED", "stats/429", { "retry-after": "61" });
  if (scenario === "stats-scope-error") return problem(403, "INSUFFICIENT_SCOPE", "stats/403");
  const body = {
    watch_time: { total_minutes: 300, shows_minutes: 100, anime_minutes: 80, movies_minutes: 120, extra: 7 },
    shows: { titles: 2, episodes_watched: 4 }, anime: { titles: 1, episodes_watched: 2 },
    movies: { watched: 1 }, streak: { current_days: 3, longest_days: 9, active_today: true },
    computed_at: scenario === "stats-null" ? null : timestamp, refreshing: true,
    games: { play_minutes: 123, played: 4, finished: 1 }, extra: "ignored",
  };
  if (scenario === "stats-invalid") body.movies.watched = "one";
  if (scenario === "stats-reflected") body.extra = token;
  return Response.json(body);
}

let calendarCalls = 0;
let calendarRateLimitedAt;

function calendar(url, options, headers) {
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  assert.equal(headers.has("idempotency-key"), false);
  calendarCalls += 1;
  const timezone = "Europe/Paris";

  if (scenario === "calendar-empty") {
    const expected = [
      [{}, "2026-11-02", "2026-11-08"],
      [{ start: "2028-02-29" }, "2028-02-29", "2028-03-06"],
      [{ days: "1" }, "2026-11-02", "2026-11-02"],
    ][calendarCalls - 1];
    assert.ok(expected);
    const [params, start, end] = expected;
    assert.deepEqual([...url.searchParams], Object.entries(params));
    return Response.json({ start, end, timezone, data: [], games: [] });
  }

  if (scenario === "calendar-scope-error" || scenario === "calendar-invalid-response") {
    assert.equal(calendarCalls, 1);
    assert.equal(url.search, "");
    if (scenario === "calendar-scope-error") return problem(403, "INSUFFICIENT_SCOPE", "calendar/request-403");
    return Response.json({ start: "2026-11-02", end: "2026-11-08", timezone, data: [{ show: seriesRating.work }], games: [] });
  }

  const retry = scenario === "calendar-retry";
  assert.ok(retry || scenario === "search-and-library");
  const start = "2026-11-02";
  assert.deepEqual([...url.searchParams].sort(), [["days", retry ? "31" : "7"], ["start", start]]);
  if (retry && calendarCalls === 1) {
    calendarRateLimitedAt = performance.now();
    return problem(429, "RATE_LIMITED", "calendar/request-429", { "retry-after": "1" });
  }
  assert.equal(calendarCalls, retry ? 2 : 1);
  if (retry) assert.ok(performance.now() - calendarRateLimitedAt >= 990);

  const seriesEpisode = {
    show: { ...seriesRating.work, status: "up_to_date", ids: { ...seriesRating.work.ids, extra: "unused" } },
    episode: { season: 2, number: 1, title: "unused" },
    episode_tmdb_id: 790,
    name: "After Hours",
    air_date: "2026-11-03",
    air_time: { kind: "instant", at: "2026-11-03T20:41:55.120Z", timezone: "UTC" },
    is_season_premiere: true,
    is_season_finale: false,
    is_mid_season_finale: false,
    watched: true,
    extra: "unused",
  };
  const animeEpisode = {
    ...seriesEpisode,
    show: animeRating.work,
    episode: { season: 0, number: 2 },
    episode_tmdb_id: null,
    name: null,
    air_date: "2026-11-04",
    air_time: { kind: "local_clock", time: "21:00" },
    is_season_premiere: false,
    is_season_finale: true,
    watched: false,
  };
  return Response.json({
    start,
    end: retry ? "2026-12-02" : "2026-11-08",
    timezone,
    data: [
      seriesEpisode,
      { show: historyMovie },
      animeEpisode,
      { show: { type: "game" } },
      { ...animeEpisode, episode: { season: 1, number: 3 }, air_date: "2026-11-06", air_time: null },
    ],
    games: [{
      game: {
        type: "game", ids: { refract: "g_game", rmdb: null },
        title: "Test Game", original_title: null, year: 2026,
      },
      release_date: "2026-11-05",
    }],
    extra: "unused",
  });
}

let listsCalls = 0;
let listsRateLimitedAt;

function lists(url, options, headers) {
  assert.equal(url.pathname, "/v1/lists");
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  assert.equal(headers.has("idempotency-key"), false);
  listsCalls += 1;

  const normal = {
    id: "list_weekend", name: "Sélection du week-end", description: "Films à revoir",
    visibility: "public", is_smart: false, item_count: 7,
    url: "https://getrefract.app/list/weekend", created_at: "2026-10-25T18:30:00Z", updated_at: timestamp,
    items: [{ type: "game" }],
  };
  const smart = {
    id: "list_smart", name: "Animes à découvrir", description: null, visibility: "new_visibility",
    is_smart: true, item_count: 0, url: null, created_at: timestamp, updated_at: timestamp,
    filters: { anime: true },
  };
  const empty = { data: [], next_cursor: null, has_more: false };

  if (scenario === "lists-pages" || scenario === "search-and-library") {
    const limit = scenario === "lists-pages" ? "200" : "2";
    const pages = [
      [null, { data: [normal, smart], next_cursor: "Ab_-9Q", has_more: true, extra: "unused" }],
      ["Ab_-9Q", { ...empty, next_cursor: "q_8-B", has_more: true }],
      ["q_8-B", empty],
    ];
    const [cursor, page] = pages[listsCalls - 1];
    const query = cursor === null ? { limit } : { limit, cursor };
    assert.deepEqual(Object.fromEntries(url.searchParams), query);
    assert.equal(url.searchParams.size, Object.keys(query).length);
    return Response.json(page);
  }

  if (scenario === "lists-retry") {
    assert.deepEqual([...url.searchParams].sort(), [["cursor", "Ab_-9Q"], ["limit", "1"]]);
    if (listsCalls === 1) {
      listsRateLimitedAt = performance.now();
      return problem(429, "RATE_LIMITED", "lists/request-429", { "retry-after": "1" });
    }
    assert.equal(listsCalls, 2);
    assert.ok(performance.now() - listsRateLimitedAt >= 990);
    return Response.json(empty);
  }

  assert.equal(listsCalls, 1);
  if (scenario === "lists-cursor-error") {
    assert.deepEqual([...url.searchParams].sort(), [["cursor", "expired"], ["limit", "50"]]);
    return problem(400, "INVALID_CURSOR", "lists/request-400");
  }
  assert.deepEqual([...url.searchParams], [["limit", "50"]]);
  if (scenario === "lists-scope-error") return problem(403, "INSUFFICIENT_SCOPE", "lists/request-403");
  if (scenario === "lists-invalid-page") return Response.json({ ...empty, has_more: true });
  if (scenario === "lists-invalid-list") return Response.json({ ...empty, data: [{ ...normal, item_count: "7" }] });
  if (scenario === "lists-reflected") return Response.json({ ...empty, data: [{ ...normal, description: token }] });
  assert.equal(scenario, "lists-default");
  return Response.json(empty);
}

let listItemsCalls = 0;
let listItemsRateLimitedAt;

function listItems(url, options, headers) {
  listItemsCalls += 1;
  const id = {
    "list-items-smart": "list_smart",
    "list-items-missing": "list_missing",
  }[scenario] ?? "list_weekend";
  assert.equal(url.pathname, `/v1/lists/${id}/items`);
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  assert.equal(headers.has("idempotency-key"), false);

  const { type, is_anime, ids, title, original_title, year } = animeEntry();
  const anime = { type, is_anime, ids, title, original_title, year, position: 4, note: null, added_at: timestamp };
  const movie = {
    type: "movie", is_anime: false, ids: { refract: "m_a", tmdb: 123, imdb: "tt1234567", tvdb: null },
    title: "Un autre jour", original_title: "Another Day", year: 2001,
    position: 9, note: "À revoir", added_at: "2026-10-25T18:30:00Z",
  };
  const items = [anime, { type: "future_type" }, movie];

  if (scenario === "list-items-pages") {
    const cursors = [null, "Ab_-9Q", "q_8-B"];
    assert.ok(listItemsCalls <= cursors.length);
    const cursor = cursors[listItemsCalls - 1];
    const query = cursor === null ? [["limit", "200"]] : [["cursor", cursor], ["limit", "200"]];
    assert.deepEqual([...url.searchParams].sort(), query);
    if (listItemsCalls === 1) return page(items, cursors[1]);
    if (listItemsCalls === 2) return page([{ type: "game" }], cursors[2]);
    return page([]);
  }

  if (scenario === "list-items-retry") {
    assert.deepEqual([...url.searchParams].sort(), [["cursor", "Ab_-9Q"], ["limit", "1"]]);
    if (listItemsCalls === 1) {
      listItemsRateLimitedAt = performance.now();
      return problem(429, "RATE_LIMITED", "list-items/request-429", { "retry-after": "1" });
    }
    assert.equal(listItemsCalls, 2);
    assert.ok(performance.now() - listItemsRateLimitedAt >= 990);
    return page([]);
  }

  assert.equal(listItemsCalls, 1);
  if (scenario === "list-items-cursor") {
    assert.deepEqual([...url.searchParams].sort(), [["cursor", "expired"], ["limit", "50"]]);
    return problem(400, "INVALID_CURSOR", "list-items/request-400");
  }
  assert.deepEqual([...url.searchParams], [["limit", "50"]]);
  if (scenario === "list-items-scope") return problem(403, "INSUFFICIENT_SCOPE", "list-items/request-403");
  if (scenario === "list-items-missing") return problem(404, "NOT_FOUND", "list-items/request-404");
  if (scenario === "list-items-smart") return problem(422, "SMART_LIST_UNSUPPORTED", "list-items/request-422");
  if (scenario === "list-items-invalid-page") {
    return Response.json({ data: [], next_cursor: null, has_more: true });
  }
  if (scenario === "list-items-invalid-item") return page([{ ...movie, position: "9" }]);
  if (scenario === "list-items-reflected") return page([{ ...movie, note: token }]);
  if (scenario === "search-and-library") return page(items);
  assert.equal(scenario, "list-items-default");
  return page([]);
}

let createListCalls = 0;
let createListPrevious;
const createListApprovalPlans = {
  "create-list-modern-stdio": [
    null,
    { body: { name: "Liste publique", description: null, visibility: "public" }, retry: true },
    { body: { name: "Liste publique", description: null, visibility: "public" }, retry: true },
    null,
  ],
  "create-list-http": [
    null,
    { body: { name: "Sélection du week-end", description: "Films et séries à voir", visibility: "followers" },
      key: '"12345678-1234-4234-8234-123456789abc"' },
    { body: { name: "Sélection publique", visibility: "public" } },
    null,
  ],
  "create-list-legacy-http": [
    { body: { name: "Liste privée" } },
    { body: { name: "Liste privée explicite", description: null, visibility: "private" } },
    null,
  ],
};
let createListApprovalCalls = 0;
let createListApprovalFailure;

function createListApprovalRequest(url, options, headers) {
  try {
    if (createListApprovalFailure) throw createListApprovalFailure;
    const expected = createListApprovalPlans[scenario][createListApprovalCalls++];
    if (expected === null) return stats(url, options);
    return createList(url, options, headers, expected);
  } catch (error) {
    createListApprovalFailure = error;
    throw error;
  }
}

function createList(url, options, headers, expected) {
  assert.equal(url.pathname, "/v1/lists");
  assert.equal(options.method, "POST");
  assert.ok(options.signal instanceof AbortSignal);
  const key = headers.get("idempotency-key");
  assert.match(key, /^"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"$/i);
  const body = JSON.parse(options.body);
  createListCalls++;
  if (expected) {
    assert.deepEqual(body, expected.body);
    if (expected.key) assert.equal(key, expected.key);
  }
  if (scenario === "create-list-retry") assert.equal(key, '"12345678-1234-4234-8234-123456789abc"');
  if (scenario === "create-list-default") assert.equal(Object.hasOwn(body, "visibility"), false);
  if (scenario === "create-list-retry" || expected?.retry) {
    if (createListCalls === 1) {
      createListPrevious = [key, options.body];
      return problem(429, "RATE_LIMITED", "create/429", { "retry-after": "0" });
    }
    assert.deepEqual([key, options.body], createListPrevious);
  }
  if (scenario === "create-list-error") return Response.json({ code: "CONFLICT", request_id: "create/409", detail: "duplicate_list_name" }, { status: 409 });
  if (scenario === "create-list-invalid") return Response.json({ id: "bad" }, { status: 201 });
  return Response.json({ id: "list_new", name: body.name, description: body.description ?? null,
    visibility: body.visibility ?? "private", is_smart: false, item_count: 0, url: null,
    created_at: timestamp, updated_at: timestamp }, { status: scenario === "create-list-wrong-status" ? 200 : 201 });
}

let updateCalls = 0;
let updatePrevious;
const updateApprovalPlans = {
  'update-list-modern-stdio': [null, { name: 'Partagée', description: '', visibility: 'public' }, { description: null }, { visibility: 'followers' }, { visibility: 'private' }, null],
  'update-list-modern-http': [null, { name: 'Partagée', description: '', visibility: 'public' }, { description: null }, { visibility: 'followers' }, { visibility: 'private' }, null],
  'update-list-legacy-http': [{ visibility: 'private' }, null],
};
let updateApprovalCalls = 0;
let updateApprovalFailure;
function updateApprovalRequest(url, options, headers) {
  try {
    if (updateApprovalFailure) throw updateApprovalFailure;
    const expected = updateApprovalPlans[scenario][updateApprovalCalls++];
    if (expected === null) return stats(url, options);
    assert.deepEqual(JSON.parse(options.body), expected);
    return updateList(url, options, headers);
  } catch (error) {
    updateApprovalFailure = error;
    throw error;
  }
}
function updateList(url, options, headers) {
  assert.equal(url.pathname, "/v1/lists/list_weekend");
  assert.equal(url.search, "");
  assert.equal(options.method, "PATCH");
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(headers.get("idempotency-key"), null);
  assert.equal(headers.get("content-type"), "application/json");
  const body = JSON.parse(options.body);
  updateCalls++;
  if (scenario === "update-list-empty") assert.deepEqual(body, {});
  if (scenario === "update-list-description") assert.deepEqual(body, { description: "" });
  if (["update-list-http", "update-list-retry"].includes(scenario)) assert.deepEqual(body, { description: null, visibility: "followers" });
  if (scenario === "update-list-unicode") assert.deepEqual(body, { name: "😀".repeat(200), description: "😀".repeat(2000) });
  if (scenario === "update-list-retry" && updateCalls === 1) {
    updatePrevious = options.body;
    rateLimitedAt = Date.now();
    return problem(429, "RATE_LIMITED", "update/429", { "retry-after": "1" });
  }
  if (scenario === "update-list-retry") {
    assert.equal(options.body, updatePrevious);
    assert.ok(Date.now() - rateLimitedAt >= 950);
  }
  if (scenario === "update-list-error") return Response.json({ code: "CONFLICT", request_id: "update/409", detail: "duplicate_list_name" }, { status: 409 });
  if (scenario === "update-list-invalid") return Response.json({ id: "list_weekend" });
  return Response.json({ id: scenario === "update-list-wrong-id" ? "other" : "list_weekend", name: body.name ?? "Week-end", description: Object.hasOwn(body, "description") ? body.description : "À voir",
    visibility: body.visibility ?? "private", is_smart: false, item_count: 2, url: null,
    created_at: timestamp, updated_at: timestamp }, { status: scenario === "update-list-wrong-status" ? 201 : 200 });
}

globalThis.fetch = async (input, options) => {
  if (scenario?.startsWith('unavailable-')) {
    calls++;
    if (scenario === 'unavailable-retry' && calls === 2) return Response.json({ cursor: 'head' });
    return problem(503, 'UNAVAILABLE', `unavailable/${calls}`, { 'Retry-After': '0' });
  }
  if (scenario?.startsWith('preview-')) return approvalPreviewFetch(input, options, scenario);
  if (scenario?.startsWith('status-approval-')) return statusApprovalFetch(input, options, scenario, token);
  if (scenario?.startsWith('delete-list-')) return deleteListFetch(input, options, scenario, token);
  if (scenario?.startsWith('reorder-list-')) return reorderListFetch(input, options, scenario, token);
  if (scenario?.startsWith('remove-rating-')) return removeRatingFetch(input, options, scenario, token);
  if (scenario?.startsWith('remove-watch-')) return removeWatchFetch(input, options, scenario, token);
  if (scenario?.startsWith('export-')) return exportFetch(input, options, scenario, token);
  if (modifyPlans[scenario]) return modifyItems(input, options);
  if (removalExpected) return removeFromLibrary(input, options);
  // Lectures d’aperçu des formulaires : hors des séquences d’écriture vérifiées ci-dessous.
  const previewPath = new URL(input).pathname;
  if (/^set-(rating|watchlist)/.test(scenario) && previewPath.startsWith('/v1/library/') && (options.method ?? 'GET') === 'GET') {
    const id = previewPath.slice('/v1/library/'.length);
    return Response.json(libraryItem({ ids: { refract: id, tmdb: null, imdb: null, tvdb: null }, title: 'Le Film' }));
  }
  if (scenario?.startsWith('update-list-') && previewPath === '/v1/lists' && (options.method ?? 'GET') === 'GET') {
    return page([{ id: 'list_weekend', name: 'Week-end', description: null, visibility: 'private', is_smart: false,
      item_count: 2, url: null, created_at: timestamp, updated_at: timestamp }]);
  }
  if (scenario?.startsWith("set-watchlist")) watchlistFetchCalls += 1;
  const url = new URL(input);
  const headers = new Headers(options.headers);
  assert.equal(url.origin, "https://getrefract.app");
  assert.equal(options.redirect, "error");
  assert.ok(headers.get("authorization") === `Bearer ${token}`);
  if (scenario === 'external-search' || scenario === 'external-search-empty' || scenario === 'external-search-error' || scenario === 'external-search-mismatch') {
    assert.equal(options.method, 'GET');
    assert.equal(options.body, undefined);
    const type = url.searchParams.get('type');
    assert.ok(['movie', 'show'].includes(type));
    assert.deepEqual([...url.searchParams], [['type', type]]);
    const expected = {
      '/v1/search/tmdb/123': ['movie', 'tmdb'],
      '/v1/search/tmdb/789': ['show', 'tmdb'],
      '/v1/search/imdb/tt1234567': ['movie', 'imdb'],
      '/v1/search/imdb/tt7654321': ['show', 'imdb'],
      '/v1/search/tvdb/456': ['show', 'tvdb'],
    }[url.pathname];
    assert.ok(expected);
    assert.equal(type, expected[0]);
    if (scenario === 'external-search-empty') return Response.json({ data: [] });
    if (scenario === 'external-search-error') return problem(403, 'INSUFFICIENT_SCOPE', 'external/request-403');
    if (scenario === 'external-search-mismatch') return Response.json({ data: [{
      type: 'show', is_anime: false, ids: { refract: 'r_wrong', tmdb: 123, imdb: null, tvdb: null },
      title: 'Wrong type', original_title: null, year: 2020,
    }] });
    return Response.json({ data: [{
      type, is_anime: type === 'show', ids: { refract: `r_${expected[1]}`, tmdb: 123, imdb: 'tt1234567', tvdb: 456 },
      title: 'Resolved title', original_title: null, year: 2020,
    }] });
  }
  if (scenario === "read-pages") {
    const cursor = url.searchParams.get("cursor");
    const limit = url.searchParams.get("limit");
    if (url.pathname === "/v1/history/movies") {
      assert.equal(limit, "2");
      return cursor === null ? page([firstPlay], "movie_next") : page([replay]);
    }
    if (url.pathname === "/v1/history/episodes") {
      assert.equal(limit, "2");
      assert.equal(cursor, null);
      return page([episodeWatch]);
    }
    if (url.pathname === "/v1/ratings") {
      assert.equal(url.searchParams.get("target"), "movie");
      assert.equal(limit, "2");
      return cursor === null ? page([movieRating], "next") : page([]);
    }
    if (url.pathname === "/v1/watchlist") {
      assert.equal(url.searchParams.get("type"), "show");
      assert.equal(url.searchParams.get("anime"), "false");
      assert.equal(limit, "2");
      return cursor === null ? page([plannedSeries], "next") : page([]);
    }
    if (url.pathname === "/v1/up-next") {
      assert.equal(limit, "2");
      return cursor === null ? page([seriesUpNext], "next") : page([]);
    }
    if (url.pathname === "/v1/library") {
      assert.equal(limit, "50");
      return page([], "next");
    }
  }
  if (ratingApprovalPlans[scenario]) return ratingApprovalRequest(url, options, headers);
  if (createListApprovalPlans[scenario]) return createListApprovalRequest(url, options, headers);
  if (updateApprovalPlans[scenario]) return updateApprovalRequest(url, options, headers);
  if (scenario?.startsWith("update-list-")) return updateList(url, options, headers);
  if (url.pathname === "/v1/lists" && options.method === "POST") return createList(url, options, headers);
  if (scenario?.startsWith("set-watchlist") || url.pathname.startsWith("/v1/watchlist/")) {
    return setWatchlist(url, options, headers);
  }
  if (scenario?.startsWith("changes-")) return changes(url, options, headers);
  if (scenario?.startsWith("list-items-") || /^\/v1\/lists\/[^/]+\/items$/.test(url.pathname)) {
    return listItems(url, options, headers);
  }
  if (scenario?.startsWith("lists-") || url.pathname === "/v1/lists") return lists(url, options, headers);
  if (url.pathname === "/v1/calendar") return calendar(url, options, headers);
  assert.ok(!scenario?.startsWith("calendar-"));
  if (url.pathname === "/v1/stats") return stats(url, options);
  if (url.pathname === "/v1/watchlist") return watchlist(url, options, headers);
  assert.ok(!scenario?.startsWith("watchlist-"));
  if (url.pathname === "/v1/up-next") return upNext(url, options, headers);
  assert.ok(!scenario?.startsWith("up-next-"));
  assert.ok(!["set-rating-invalid", "set-status-invalid"].includes(scenario));
  if (scenario?.startsWith("set-status") || (options.method === "PUT" && url.pathname.startsWith("/v1/library/"))) {
    return setStatus(url, options, headers);
  }
  if (options.method === "PUT" && url.pathname.startsWith("/v1/ratings/")) {
    return setRating(url, options, headers);
  }
  if (options.method !== "GET") return logWatch(url, options, headers);
  if (url.pathname === "/v1/history/movies") return history(url, "movies");
  if (url.pathname === "/v1/history/episodes") return history(url, "episodes");
  if (url.pathname === "/v1/ratings"
      && (scenario?.startsWith("ratings-")
        || (scenario === "search-and-library" && url.searchParams.get("target") === "episode"))) {
    return personalRatings(url);
  }
  if (scenario === "library-entry" || scenario === "search-and-library") {
    if (url.pathname.startsWith("/v1/library/")) return libraryEntry(url);
    if (url.pathname === "/v1/ratings") return libraryEntryRatings(url);
  }
  assert.equal(url.pathname, "/v1/library");
  if (scenario?.startsWith("library-explicit")) {
    const expected = scenario === "library-explicit-empty"
      ? { limit: "50", cursor: "opaque_cursor_2", anime: "false", revisiting: "false" }
      : { limit: "17", cursor: "opaque_cursor_1", type: "show", status: "completed", anime: "false", revisiting: "true" };
    assert.deepEqual([...url.searchParams].sort(), Object.entries(expected).sort());
    return scenario === "library-explicit-empty"
      ? page([], "opaque_cursor_3")
      : page([libraryItem({ ids: { refract: "s_a", tmdb: 123, imdb: null, tvdb: null }, type: "show", title: "Alpha" })], "opaque_cursor_2");
  }
  const libraryLimit = url.searchParams.get("limit");
  assert.ok(["50", "200"].includes(libraryLimit));
  const cursor = url.searchParams.get("cursor");
  const expectedParams = { limit: libraryLimit };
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

let changesCalls = 0;
let changesRetryAt;
function changes(url, options, headers) {
  assert.equal(options.method, "GET");
  assert.equal(options.body, undefined);
  assert.equal(headers.has("idempotency-key"), false);
  changesCalls += 1;
  if (scenario === "changes-head") {
    assert.equal(changesCalls, 1);
    assert.equal(url.pathname, "/v1/changes/head");
    assert.equal(url.search, "");
    return Response.json({ cursor: "head", ignored: true });
  }
  assert.equal(url.pathname, "/v1/changes");
  const cursor = url.searchParams.get("cursor");
  let limit = "100";
  if (scenario === "changes-pages") {
    const expected = [["head", "100"], ["empty", "500"], ["terminal", "1"]][changesCalls - 1];
    assert.ok(expected);
    assert.equal(cursor, expected[0]);
    limit = expected[1];
  } else if (scenario === "changes-retry") {
    assert.equal(cursor, "retry");
    limit = "2";
  } else {
    assert.equal(changesCalls, 1);
    assert.equal(cursor, "expired");
  }
  assert.deepEqual([...url.searchParams].sort(), [["cursor", cursor], ["limit", limit]]);
  if (scenario === "changes-reset") return problem(410, "SYNC_RESET_REQUIRED", "changes/request-410");
  if (scenario === "changes-invalid") return Response.json({ data: [], next_cursor: null, has_more: false });
  if (scenario === "changes-reflected") return Response.json({ data: [], next_cursor: token, has_more: false });
  if (scenario === "changes-retry") {
    if (changesCalls === 1) {
      changesRetryAt = performance.now();
      return problem(429, "RATE_LIMITED", "changes/retry", { "retry-after": "1" });
    }
    assert.equal(changesCalls, 2);
    assert.ok(performance.now() - changesRetryAt >= 990);
    return Response.json({ data: [], next_cursor: "retried", has_more: false });
  }
  assert.equal(scenario, "changes-pages");
  const data = cursor === "head" ? [
    { type: "library_item", action: "upsert", changed_at: timestamp, ids: historyShow.ids, item: animeEntry() },
    { type: "episode_watch", action: "delete", changed_at: timestamp, show: historyShow.ids, episode: episodeWatch.episode, item: null },
    { type: "movie_play", action: "upsert", changed_at: timestamp, play_id: firstPlay.id, movie: historyMovie.ids, item: firstPlay },
    { type: "show_rewatch", action: "delete", changed_at: timestamp, rewatch_id: "rewatch_a", show: null, item: null },
    { type: "rating", action: "upsert", changed_at: timestamp, target: "show", ids: historyShow.ids, episode: null, item: animeRating },
    { type: "game_session", action: "delete", changed_at: timestamp, session_id: "session_a", game: null, item: null },
    { type: "future_type", action: "delete", changed_at: timestamp },
  ] : [];
  return Response.json({ data, next_cursor: cursor === "head" ? "empty" : cursor === "empty" ? "terminal" : "caught_up", has_more: cursor !== "terminal" });
}
const modifyPlans = {
  "modify-items-validation": ["GET"],
  "modify-items-add": ["LIST", "PUT", "LIST", "PUT", "LIST", "PUT", "GET"],
  "modify-items-remove": ["LIST", "WORK", "GET", "LIST", "WORK", "LIST", "WORK", "LIST", "WORK", "LIST", "WORK", "LIST", "WORK", "GET", "DELETE", "LIST", "WORK", "DELETE", "GET"],
  "modify-items-legacy-stdio": ["LIST", "WORK", "DELETE", "GET"],
  "modify-items-http": ["LIST", "PUT", "LIST", "GET"],
  "modify-items-modern-http": ["LIST", "WORK", "LIST", "WORK", "PUT", "LIST", "WORK", "DELETE", "GET"],
  "modify-items-errors": ["LIST", "PUT", "LIST", "PUT", "LIST", "PUT", "LIST", "PUT", "GET"],
  "modify-items-public": ["LIST", "WORK", "PUT", "GET"],
  "modify-items-followers": ["LIST", "LIST", "WORK", "PUT", "GET"],
  "modify-items-unknown": ["LIST", "WORK", "PUT", "GET"],
  "modify-items-cycle": ["LIST", "LIST", "WORK", "PUT", "GET"],
  "modify-items-bounded": ["LIST", "LIST", "LIST", "LIST", "LIST", "WORK", "PUT", "GET"],
  "modify-items-invalid-page": ["LIST", "WORK", "PUT", "GET"],
  "modify-items-visibility-error": ["LIST", "GET"],
  "modify-items-visibility-changed": ["LIST", "PUT", "LIST", "LIST", "WORK", "PUT", "GET"],
};
let modifyCalls = 0;
let modifyFailure;
let modifyRetryAt;
let modifyTime = Date.now();
if (scenario === "modify-items-remove") Date.now = () => modifyTime;

function modifyListPage(url, index) {
  assert.equal(url.pathname, "/v1/lists");
  let cursor;
  if (["modify-items-followers", "modify-items-bounded", "modify-items-cycle"].includes(scenario) && index > 0) {
    cursor = `list_page_${index}`;
  }
  const expectedParams = cursor ? [["limit", "200"], ["cursor", cursor]] : [["limit", "200"]];
  assert.deepEqual([...url.searchParams], expectedParams);

  const list = (visibility) => ({
    id: "list_weekend", name: "Week-end", description: null, visibility, is_smart: false, item_count: 7,
    url: null, created_at: timestamp, updated_at: timestamp,
  });
  if (scenario === "modify-items-visibility-error") return problem(403, "INSUFFICIENT_SCOPE", "modify/list-403");
  if (scenario === "modify-items-cycle") return index === 0 ? page([], "list_page_1") : page([list("private")], cursor);
  if (scenario === "modify-items-bounded") return page([], `list_page_${index + 1}`);
  if (scenario === "modify-items-invalid-page") {
    return Response.json({ data: [list("private")], next_cursor: null, has_more: true });
  }
  if (scenario === "modify-items-followers") return index === 0 ? page([], "list_page_1") : page([list("followers")]);
  if (scenario === "modify-items-unknown") return page([list("future_visibility")]);
  const publicList = ["modify-items-public", "modify-items-modern-http"].includes(scenario)
    || (["modify-items-http", "modify-items-visibility-changed"].includes(scenario) && index >= 2);
  return page([list(publicList ? "public" : "private")]);
}

function modifyItems(input, options) {
  try {
    if (modifyFailure) throw modifyFailure;
    const index = modifyCalls++;
    const url = new URL(input);
    const expected = modifyPlans[scenario][index];
    assert.equal(options.method, expected === "LIST" || expected === "WORK" ? "GET" : expected);
    assert.equal(url.origin, "https://getrefract.app");
    assert.equal(options.redirect, "error");
    assert.equal(options.body, undefined);
    assert.deepEqual([...new Headers(options.headers)], [["accept", "application/json, application/problem+json"], ["authorization", `Bearer ${token}`]]);
    if (expected === "LIST") return modifyListPage(url, index);
    assert.equal(url.search, "");
    if (expected === "WORK") {
      assert.equal(url.pathname, "/v1/library/m_a");
      return Response.json(libraryItem({ ids: { refract: "m_a", tmdb: 123, imdb: null, tvdb: null }, title: "Le Film" }));
    }
    if (options.method === "GET") {
      assert.equal(url.pathname, "/v1/stats");
      if (scenario === "modify-items-remove" && modifyPlans[scenario].indexOf("GET") === index) modifyTime += 10 * 60 * 1000;
      return stats(url, options);
    }
    assert.match(url.pathname, /^\/v1\/lists\/list_weekend\/items\/m_(a|conflict|unsafe|smart|invalid)$/);
    if (["modify-items-add", "modify-items-visibility-changed"].includes(scenario) && index === 1) {
      modifyRetryAt = performance.now();
      return problem(429, "RATE_LIMITED", "modify/429", { "retry-after": scenario === "modify-items-add" ? "1" : "0" });
    }
    if (scenario === "modify-items-add" && index === 3) assert.ok(performance.now() - modifyRetryAt >= 990);
    if (url.pathname.endsWith("m_conflict") || url.pathname.endsWith("m_unsafe")) {
      return Response.json({ code: "CONFLICT", request_id: "modify/409", detail: url.pathname.endsWith("m_conflict") ? "ITEM_ALREADY_IN_LIST" : `Bearer ${token}` }, { status: 409 });
    }
    if (url.pathname.endsWith("m_smart")) return problem(422, "SMART_LIST_UNSUPPORTED", "modify/422");
    if (url.pathname.endsWith("m_invalid")) return Response.json({});
    if (options.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json({ type: "movie", is_anime: false, ids: { refract: "m_a", tmdb: 123, imdb: null, tvdb: null }, title: "Un autre jour", original_title: null, year: 2001, position: 9, note: null, added_at: timestamp }, { status: index === 5 ? 200 : 201 });
  } catch (error) {
    modifyFailure = error;
    throw error;
  }
}
