import { appendFileSync } from "node:fs";

// Fetch simulé pour scripts/live-check.js. Aucun appel réseau réel.
// Chaque requête est consignée (méthode et chemin seulement) dans LIVE_CHECK_FETCH_LOG.
const scenario = process.env.REFRACT_TEST_SCENARIO ?? "live-ok";
const logPath = process.env.LIVE_CHECK_FETCH_LOG;
const timestamp = "2026-10-27T20:41:55.120Z";

const libraryItem = {
  type: "show",
  is_anime: false,
  ids: { refract: "s_fake1", tmdb: 1, imdb: null, tvdb: null },
  title: "Titre Fictif Secret",
  original_title: null,
  year: 2020,
  status: "in_progress",
  rewatch_count: 0,
  added_at: timestamp,
  updated_at: timestamp,
  progress: null,
  revisit: null,
};

const listItem = {
  type: "movie",
  is_anime: false,
  ids: { refract: "m_fake1", tmdb: 2, imdb: null, tvdb: null },
  title: "Film Fictif Secret",
  original_title: null,
  year: 2001,
  position: 1,
  note: null,
  added_at: timestamp,
};

const list = (id, isSmart) => ({
  id,
  name: "Liste fictive",
  description: null,
  visibility: "private",
  is_smart: isSmart,
  item_count: 1,
  url: null,
  created_at: timestamp,
  updated_at: timestamp,
});

const page = (data) => Response.json({ data, next_cursor: null, has_more: false });

function problem(status, code, requestId) {
  return Response.json({ code, request_id: requestId }, { status, headers: { "content-type": "application/problem+json" } });
}

function route(method, pathname, search) {
  if (method !== "GET") return problem(405, "METHOD_NOT_ALLOWED", "fake/405");
  const empty = scenario === "live-empty";
  if (pathname === "/v1/library") {
    if (scenario === "live-scope") return problem(403, "INSUFFICIENT_SCOPE", "fake/scope-library");
    return page(empty ? [] : [libraryItem]);
  }
  if (pathname === "/v1/library/s_fake1") return Response.json(libraryItem);
  if (pathname === "/v1/stats") {
    const series = { titles: 1, episodes_watched: 2 };
    return Response.json({
      watch_time: { total_minutes: 10, shows_minutes: 6, anime_minutes: 0, movies_minutes: 4 },
      shows: series, anime: series, movies: { watched: 1 },
      streak: { current_days: 1, longest_days: 2, active_today: true },
      computed_at: null, refreshing: false,
    });
  }
  if (pathname === "/v1/calendar") {
    const start = search.get("start") ?? "2026-12-24";
    return Response.json({ start, end: start, timezone: "Europe/Paris", data: [] });
  }
  if (pathname === "/v1/lists") return page([list("list_fake_smart", true), list("list_fake1", false)]);
  if (pathname === "/v1/lists/list_fake1/items") return page(empty ? [] : [listItem]);
  if (pathname === "/v1/changes/head") return Response.json({ cursor: "head_fake_cursor" });
  if (pathname === "/v1/changes") return Response.json({ data: [], next_cursor: "next_fake_cursor", has_more: false });
  if (pathname.startsWith("/v1/history/") || pathname.startsWith("/v1/ratings") || pathname.startsWith("/v1/up-next") || pathname.startsWith("/v1/watchlist")) {
    return page([]);
  }
  return problem(404, "NOT_FOUND", "fake/404");
}

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url ?? input.href);
  const method = (options.method ?? "GET").toUpperCase();
  if (logPath) appendFileSync(logPath, `${JSON.stringify({ method, path: url.pathname })}\n`);
  return route(method, url.pathname, url.searchParams);
};
