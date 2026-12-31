import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { validateListFields } from "./list-fields.js";

const LIBRARY_URL = "https://getrefract.app/v1/library";
const GAMES_URL = "https://getrefract.app/v1/games";
const GAME_LIBRARY_URL = GAMES_URL + "/library";
const GAME_SESSIONS_URL = GAMES_URL + "/sessions";
const RATINGS_URL = "https://getrefract.app/v1/ratings";
const HISTORY_URL = "https://getrefract.app/v1/history";
const UP_NEXT_URL = "https://getrefract.app/v1/up-next";
const WATCHLIST_URL = "https://getrefract.app/v1/watchlist";
const STATS_URL = "https://getrefract.app/v1/stats";
const CALENDAR_URL = "https://getrefract.app/v1/calendar";
const LISTS_URL = "https://getrefract.app/v1/lists";
const GAME_RATINGS_URL = RATINGS_URL + "/games";
const CHANGES_URL = "https://getrefract.app/v1/changes";
const SEARCH_URL = "https://getrefract.app/v1/search";
export const CHANGE_CURSOR_FORMAT = /^[A-Za-z0-9_-]{1,200}$/;
export const PAGE_LIMIT = 200;
const UP_NEXT_PAGE_LIMIT = 50;
const MAX_RETRY_WAIT_SECONDS = 60;
const UNAVAILABLE_RETRY_DELAY_MS = 200;
export const CURSOR_FORMAT = /^[A-Za-z0-9_-]{1,512}$/;
export const REFRACT_ID_FORMAT = /^[A-Za-z0-9_-]{1,64}$/;
export const LIBRARY_STATUSES = Object.freeze(["in_progress", "up_to_date", "completed", "planned", "on_hold", "dropped"]);
export const GAME_LIBRARY_STATUSES = Object.freeze(["in_progress", "completed", "planned", "on_hold", "dropped"]);
export const IDEMPOTENCY_KEY_FORMAT = /^[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}$/;
const PROBLEM_CODE_FORMAT = /^[A-Z][A-Z0-9_]{0,127}$/;

export class RefractError extends Error {
  constructor(message, { status, code, requestId, retryAfterSeconds, detail, uncertain, auditField } = {}) {
    super(message);
    this.name = "RefractError";
    this.code = code;
    if (auditField) this.auditField = auditField;
    if (uncertain) this.uncertain = true;
    if (status !== undefined) this.status = status;
    if (requestId !== undefined) this.requestId = requestId;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
    if (detail !== undefined) this.detail = detail;
  }
}

function cancellationError(resource, signal) {
  if (signal?.reason instanceof RefractError) return signal.reason;
  return new RefractError(`Refract ${resource} request cancelled.`, { code: "REQUEST_CANCELLED" });
}

function protocolError(message, auditField = "shape") {
  return new RefractError(message, { code: "INVALID_RESPONSE", auditField });
}

const invalidJson = Symbol("invalid-json");

async function readJson(response, signal, resource, budget) {
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  let complete = false;
  // Cancel unblocks a pending read, including on independent mocked streams.
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  try {
    const chunks = [];
    let bytes = 0;
    for (;;) {
      budget?.check();
      if (signal?.aborted) throw cancellationError(resource, signal);
      const { done, value } = await reader.read();
      if (signal?.aborted) throw cancellationError(resource, signal);
      if (done) { complete = true; break; }
      bytes += value.byteLength;
      if (budget) budget.consumeBytes(value.byteLength, bytes);
      else if (bytes > 4 * 1024 * 1024) {
        throw new RefractError('Refract response is too large.', { code: 'MCP_RESPONSE_TOO_LARGE' });
      }
      chunks.push(Buffer.from(value));
    }
    budget?.check();
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks, bytes)));
  } catch (error) {
    if (error instanceof RefractError) throw error;
    if (signal?.aborted) throw cancellationError(resource, signal);
    if (error instanceof SyntaxError) return invalidJson;
    throw new RefractError(`Unable to read the Refract ${resource} response.`, { code: 'NETWORK_ERROR' });
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function containsIdempotencyKey(value, idempotencyKey) {
  return idempotencyKey !== undefined && value.toLowerCase().includes(idempotencyKey.toLowerCase());
}

function safeProblemField(value, secrets, idempotencyKey) {
  if (typeof value === "string" && !secrets.some((secret) => value.includes(secret)) && !containsIdempotencyKey(value, idempotencyKey)) {
    return value;
  }
}

function validateWorkId(id) {
  if (typeof id !== "string" || !REFRACT_ID_FORMAT.test(id)) {
    throw new TypeError("A valid Refract work id is required.");
  }
}

function validateListId(id) {
  if (typeof id !== "string" || !REFRACT_ID_FORMAT.test(id)) {
    throw new TypeError("A valid Refract list id is required.");
  }
}

function validateLibraryEntry(item, id) {
  if ((item?.type !== "movie" && item?.type !== "show") || item.ids?.refract !== id) {
    throw protocolError("Refract returned an invalid library entry.");
  }
}

function validateEpisodeCoordinates(season, number) {
  if (!Number.isInteger(season) || season < 0 || season > 10000) {
    throw new TypeError("A TMDB season number between 0 and 10000 is required.");
  }
  if (!Number.isInteger(number) || number < 1 || number > 100000) {
    throw new TypeError("A TMDB episode number between 1 and 100000 is required.");
  }
}

function validateRatingTarget(target) {
  if (target !== "show" && target !== "movie" && target !== "episode") {
    throw new TypeError("A show, movie or episode rating target is required.");
  }
}

function ratingUrl(id, target, season, number) {
  validateWorkId(id);
  validateRatingTarget(target);
  let url = `${RATINGS_URL}/${target}s/${id}`;
  if (target === "episode") {
    validateEpisodeCoordinates(season, number);
    url += `/${season}/${number}`;
  } else if (season !== undefined || number !== undefined) {
    throw new TypeError("TMDB season and episode numbers are only accepted for episode ratings.");
  }
  return url;
}

// `credentials` comes from loadRefractCredentials; a plain `token` stays accepted.
export function createRefractClient({ token, credentials, fetchImpl = globalThis.fetch, budgets }) {
  const provider = credentials ?? { token, secrets: () => [token] };
  if (!provider.renew && (typeof provider.token !== "string" || !/^[\x21-\x7e]+$/.test(provider.token))) {
    throw new TypeError("A valid Refract bearer token is required.");
  }
  const containsCredential = (value) => typeof value === "string" && provider.secrets().some((secret) => value.includes(secret));
  // Takes serialized JSON, so secrets are searched in their escaped form.
  const containsSecret = (serialized) => provider.secrets().some((secret) => serialized?.includes(JSON.stringify(secret).slice(1, -1)));

  // Entries that might have been applied are never evicted: once their 24 h
  // replay window expires we fail closed, including when this table fills.
  const pendingPosts = new Map();
  const postWindowMs = 24 * 60 * 60 * 1000;
  const maxPendingPosts = 256;

  async function idempotentPost(url, signal, resource, { payload, idempotencyKey, validate, ...options }) {
    const fingerprint = createHash("sha256").update(`POST\n${url}\n${JSON.stringify(payload)}`).digest("hex");
    let entry;
    if (idempotencyKey === undefined) {
      entry = pendingPosts.get(fingerprint);
      if (entry?.active) throw new RefractError("An identical operation is already in progress.", { code: "OPERATION_IN_PROGRESS", uncertain: true });
      if (entry && (Date.now() - entry.startedAt >= postWindowMs || performance.now() - entry.startedMono >= postWindowMs)) {
        throw new RefractError("The replay window has expired; verify the operation before retrying.", { code: "IDEMPOTENCY_WINDOW_EXPIRED", uncertain: true });
      }
      if (!entry) {
        if (pendingPosts.size >= maxPendingPosts) throw new RefractError("The operation recovery limit has been reached.", { code: "IDEMPOTENCY_CAPACITY_REACHED" });
        entry = { key: randomUUID(), startedAt: Date.now(), startedMono: performance.now(), active: false, uncertain: false };
        pendingPosts.set(fingerprint, entry);
      }
      entry.active = true;
      idempotencyKey = entry.key;
    }
    let dispatched = false;
    let completed = false;
    let accepted;
    const budget = budgets?.current();
    budget?.onFinalize((success, error) => {
      accepted = success;
      if (!success && dispatched) {
        if (error instanceof RefractError) error.uncertain = true;
        if (entry) entry.uncertain = true;
      }
      if (entry && completed) {
        entry.active = false;
        if (success) pendingPosts.delete(fingerprint);
      }
      return !success && completed && dispatched;
    });
    try {
      const result = await fetchJson(url, signal, resource, {
        ...options, method: "POST", payload, idempotencyKey,
        onDispatch: () => { dispatched = true; },
        // A 401 or 429 refusal proves the request was not applied.
        onRefused: () => { dispatched = false; },
      });
      if (validate && !validate(result)) throw protocolError(`Refract returned an invalid ${resource} response.`);
      completed = true;
      if (entry && (!budget || accepted !== undefined)) {
        entry.active = false;
        if (!budget || accepted) pendingPosts.delete(fingerprint);
      }
      return result;
    } catch (error) {
      const potentiallyApplied = dispatched && (!(error instanceof RefractError) || error.status === undefined || error.status >= 500 || error.code === "IDEMPOTENCY_KEY_IN_USE");
      const uncertain = potentiallyApplied || entry?.uncertain;
      if (entry) {
        entry.active = false;
        entry.uncertain = Boolean(uncertain);
        if (!entry.uncertain) pendingPosts.delete(fingerprint);
      }
      if (uncertain) {
        if (error instanceof RefractError) error.uncertain = true;
        else throw new RefractError("The write outcome is uncertain.", { code: "WRITE_OUTCOME_UNCERTAIN", uncertain: true });
      }
      throw error;
    }
  }

  async function fetchJson(url, signal, resource, { method = "GET", payload, idempotencyKey, successStatuses, conflictDetails = [], beforeRetry, onDispatch, onRefused, retryUnavailable = true } = {}) {
    const budget = budgets?.current();
    signal = budget?.signal ?? signal;
    const headers = {
      accept: "application/json, application/problem+json",
    };
    const request = { method, headers, redirect: "error", signal };
    if (payload !== undefined) {
      headers["content-type"] = "application/json";
      request.body = JSON.stringify(payload);
    }
    if (idempotencyKey !== undefined) {
      headers["idempotency-key"] = `"${idempotencyKey}"`;
    }

    const quota = budgets?.quota;
    // Set once the server has been contacted and a new attempt is decided.
    let retrying = false;
    let renewed = false;
    let refusal;
    for (let attempt = 0; ; ) {
      budget?.check();
      if (signal?.aborted) throw cancellationError(resource, signal);

      let bearer = provider.token;
      let response;
      let waited = false;
      try {
        const turn = quota?.acquire({ signal, remainingMs: budget?.remainingMs });
        if (turn) {
          await turn;
          waited = true;
        }
        // The write guard must describe the state just before the real send:
        // evaluate it again after any wait, not only before a retry.
        if (beforeRetry && (retrying || waited) && !await beforeRetry()) {
          throw refusal ?? new RefractError("The write precondition changed while waiting.", { code: "MCP_PRECONDITION_CHANGED" });
        }
        if (provider.renew) bearer = await provider.accessToken({ signal });
      } catch (error) {
        if (signal?.aborted) throw cancellationError(resource, signal);
        throw error;
      }

      budget?.beforeRequest();
      if (signal?.aborted) throw cancellationError(resource, signal);
      try {
        onDispatch?.();
        response = await fetchImpl(url, { ...request, headers: { ...headers, authorization: `Bearer ${bearer}` } });
      } catch {
        if (signal?.aborted) throw cancellationError(resource, signal);
        throw new RefractError(`Unable to reach the Refract ${resource} API.`, { code: "NETWORK_ERROR" });
      }

      const { status } = response;
      if (successStatuses && status >= 200 && status < 300) {
        if (!successStatuses.includes(status)) {
          void response.body?.cancel().catch(() => {});
          throw protocolError(`Refract returned an invalid ${resource} response.`);
        }
        if (status === 204) return;
      }

      let body = status === 204 ? undefined : await readJson(response, signal, resource, budget);
      if (body === invalidJson) {
        if (status >= 200 && status < 300) throw protocolError(`Refract returned invalid ${resource} JSON.`, "json");
        body = undefined;
      }
      if (method === "GET" && status === 200) return body;
      if (method !== "GET" && (status === 200 || status === 201)) {
        const serializedBody = JSON.stringify(body);
        if (body === null || typeof body !== "object" || Array.isArray(body)
            || containsSecret(serializedBody) || containsIdempotencyKey(serializedBody, idempotencyKey)) {
          throw protocolError(`Refract returned an invalid ${resource} response.`);
        }
        return body;
      }

      const retryAfter = response.headers.get("retry-after");
      const retryAfterSeconds = /^\d{1,6}$/.test(retryAfter) && !provider.secrets().includes(retryAfter)
        ? Number(retryAfter)
        : undefined;
      const problem = () => {
        const secrets = provider.secrets();
        const problemCode = safeProblemField(body?.code, secrets, idempotencyKey);
        const code = PROBLEM_CODE_FORMAT.test(problemCode ?? "") ? problemCode : "HTTP_ERROR";
        const requestId = safeProblemField(body?.request_id, secrets, idempotencyKey);
        const detail = safeProblemField(body?.detail, secrets, idempotencyKey);
        return new RefractError(`Refract ${resource} request failed (HTTP ${status}, ${code}).`, {
          status,
          code,
          requestId,
          retryAfterSeconds,
          detail: status === 409 && code === "CONFLICT" && conflictDetails.includes(detail) ? detail : undefined,
        });
      };

      // An expired or revoked access token is refused before anything is applied.
      if (status === 401 && body?.code === "INVALID_TOKEN" && provider.renew && !renewed) {
        renewed = true;
        onRefused?.();
        refusal = problem();
        try {
          await provider.renew(bearer, { signal });
        } catch (error) {
          if (signal?.aborted) throw cancellationError(resource, signal);
          throw error;
        }
        retrying = true;
        continue;
      }

      // Every request of this process waits, not only the refused one.
      if (status === 429 && retryAfterSeconds !== undefined) quota?.block(retryAfterSeconds);
      if (status === 429 && attempt === 0 && retryAfterSeconds <= MAX_RETRY_WAIT_SECONDS) {
        onRefused?.();
        try {
          await delay(retryAfterSeconds * 1000, undefined, { signal });
        } catch {
          throw cancellationError(resource, signal);
        }
        refusal = problem();
        retrying = true;
        attempt += 1;
        continue;
      }

      // External ID resolution can create catalog entries despite using GET.
      // Retry only ordinary reads, once, and only when the wait fits the budget.
      if (method === "GET" && retryUnavailable && status === 503 && attempt === 0) {
        const retryDate = retryAfter !== null && retryAfterSeconds === undefined && !provider.secrets().includes(retryAfter)
          && /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(retryAfter)
          ? Date.parse(retryAfter) : NaN;
        const waitMs = retryAfter === null ? UNAVAILABLE_RETRY_DELAY_MS
          : retryAfterSeconds !== undefined ? retryAfterSeconds * 1000
            : Number.isFinite(retryDate) ? Math.max(0, retryDate - Date.now()) : undefined;
        if (waitMs !== undefined && waitMs <= MAX_RETRY_WAIT_SECONDS * 1000
            && (!budget || (budget.canRequest() && waitMs < budget.remainingMs()))) {
          try {
            await delay(waitMs, undefined, { signal });
          } catch {
            throw cancellationError(resource, signal);
          }
          retrying = true;
          attempt += 1;
          continue;
        }
      }

      throw problem();
    }
  }

  async function fetchListPage(endpoint, { cursor, limit = 50, signal } = {}) {
    if (cursor !== undefined && (typeof cursor !== "string" || !CURSOR_FORMAT.test(cursor))) {
      throw new TypeError("A valid lists cursor is required.");
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 10000) {
      throw new TypeError("A lists limit between 1 and 10000 is required.");
    }

    const url = new URL(endpoint);
    url.searchParams.set("limit", String(Math.min(limit, PAGE_LIMIT)));
    if (cursor !== undefined) url.searchParams.set("cursor", cursor);

    const body = await fetchJson(url.href, signal, "lists");
    if (containsSecret(JSON.stringify(body))) {
      throw protocolError("Refract returned an invalid lists response.");
    }
    return body;
  }

  async function readCursorPage(url, signal, resource, { pageLimit = PAGE_LIMIT, rejectToken = false } = {}) {
    const page = await fetchJson(url.href, signal, resource);
    if (!Array.isArray(page?.data) || page.data.length > pageLimit
        || (rejectToken && containsSecret(JSON.stringify(page)))) {
      throw protocolError(`Refract returned an invalid ${resource} page.`);
    }

    const nextCursor = page.next_cursor;
    const canContinue = typeof nextCursor === "string" && CURSOR_FORMAT.test(nextCursor);
    if (page.has_more !== canContinue || (nextCursor !== null && !canContinue)) {
      throw protocolError(`Refract returned invalid ${resource} pagination.`, "pagination");
    }
    return { data: page.data, next_cursor: nextCursor, has_more: page.has_more };
  }

  async function singlePage(endpoint, resource, { limit, cursor, signal, filters = {}, max = PAGE_LIMIT }) {
    if (!Number.isInteger(limit) || limit < 1 || limit > max) throw new TypeError("Invalid page limit.");
    if (cursor !== undefined && (typeof cursor !== "string" || !CURSOR_FORMAT.test(cursor))) throw new TypeError("Invalid page cursor.");
    const url = new URL(endpoint);
    url.searchParams.set("limit", String(limit));
    if (cursor !== undefined) url.searchParams.set("cursor", cursor);
    for (const [key, value] of Object.entries(filters)) if (value !== undefined) url.searchParams.set(key, String(value));
    const page = await readCursorPage(url, signal, resource, { pageLimit: limit, rejectToken: true });
    if (cursor !== undefined && page.next_cursor === cursor) throw protocolError(`Refract returned a repeated ${resource} cursor.`);
    return page;
  }

  async function* cursorPages(url, signal, resource, { pageLimit = PAGE_LIMIT, rejectToken = false } = {}) {
    const seenCursors = new Set();

    for (;;) {
      const page = await readCursorPage(url, signal, resource, { pageLimit, rejectToken });
      const nextCursor = page.next_cursor;
      if (seenCursors.has(nextCursor)) {
        throw protocolError(`Refract returned a repeated ${resource} cursor.`);
      }

      yield page.data;
      if (nextCursor === null) return;
      seenCursors.add(nextCursor);
      url.searchParams.set("cursor", nextCursor);
    }
  }

  async function* ratingsPages({ target, signal, rejectToken = false } = {}) {
    const url = new URL(RATINGS_URL);
    if (target !== undefined) {
      validateRatingTarget(target);
      url.searchParams.set("target", target);
    }
    url.searchParams.set("limit", String(PAGE_LIMIT));
    yield* cursorPages(url, signal, "ratings", { rejectToken });
  }

  async function searchExternal(url, signal, type) {
    const body = await fetchJson(url.href, signal, 'external search', { retryUnavailable: false });
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Array.isArray(body.data) || body.data.length > 1
        || containsSecret(JSON.stringify(body))) {
      throw protocolError('Refract returned an invalid external search response.');
    }
    if (body.data.some((item) => type === 'game' ? item?.type !== 'game' : (item?.type === 'movie' || item?.type === 'show') && item.type !== type)) {
      throw protocolError('Refract returned a title of the wrong media type.');
    }
    return body.data;
  }

  function gameCollectionUrl(collection, listId) {
    switch (collection) {
      case "playthroughs": return GAMES_URL + "/playthroughs";
      case "sessions": return GAME_SESSIONS_URL;
      case "ratings": return GAME_RATINGS_URL;
      case "list_games":
        validateWorkId(listId);
        return LISTS_URL + "/" + listId + "/games";
      default: throw new TypeError("Invalid game collection.");
    }
  }

  async function gameWrite(url, signal, options) {
    const { validate, ...request } = options;
    let dispatched = false;
    let completed = false;
    budgets?.current()?.onFinalize((success, error) => {
      if (!success && dispatched && error instanceof RefractError) error.uncertain = true;
      return !success && completed && dispatched;
    });
    try {
      const result = await fetchJson(url, signal, "games", {
        ...request,
        onDispatch: () => { dispatched = true; },
        onRefused: () => { dispatched = false; },
      });
      if (validate && !validate(result)) throw protocolError("Refract returned an invalid game write response.");
      completed = true;
      return result;
    } catch (error) {
      if (dispatched && error instanceof RefractError && (error.status === undefined || error.status >= 500)) {
        error.uncertain = true;
      }
      if (error instanceof RefractError && error.status < 500) dispatched = false;
      throw error;
    }
  }

  return {
    async changes({ cursor, limit, signal, includeGames = false } = {}) {
      if (cursor !== undefined && (typeof cursor !== "string" || !CHANGE_CURSOR_FORMAT.test(cursor))) {
        throw new TypeError("A valid changes cursor is required.");
      }
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 10000 || cursor === undefined)) {
        throw new TypeError("A changes limit between 1 and 10000 requires a cursor.");
      }
      const url = new URL(cursor === undefined ? `${CHANGES_URL}/head` : CHANGES_URL);
      if (cursor !== undefined) {
        url.searchParams.set("cursor", cursor);
        url.searchParams.set("limit", String(Math.min(limit ?? 100, 500)));
        if (includeGames) url.searchParams.set("include", "games");
      }
      const body = await fetchJson(url.href, signal, "changes");
      if (body === null || typeof body !== "object" || Array.isArray(body)
          || containsSecret(JSON.stringify(body))) {
        throw protocolError("Refract returned an invalid changes response.");
      }
      const validCursor = (value) => typeof value === "string" && CHANGE_CURSOR_FORMAT.test(value);
      if (cursor === undefined) {
        if (!validCursor(body.cursor)) throw protocolError("Refract returned an invalid changes head cursor.");
        return { cursor: body.cursor };
      }
      // Unlike ordinary lists, the feed always supplies a cursor, even when caught up or empty.
      if (!Array.isArray(body.data) || body.data.length > 500
          || !validCursor(body.next_cursor) || typeof body.has_more !== "boolean") {
        throw protocolError("Refract returned an invalid changes page.");
      }
      return { data: body.data, next_cursor: body.next_cursor, has_more: body.has_more };
    },

    async logMovieWatch(id, { watchedAt, idempotencyKey, signal, validate } = {}) {
      validateWorkId(id);
      if (idempotencyKey !== undefined && (typeof idempotencyKey !== "string" || !IDEMPOTENCY_KEY_FORMAT.test(idempotencyKey))) {
        throw new TypeError("A valid UUID idempotency key is required.");
      }
      return idempotentPost(`${HISTORY_URL}/movies`, signal, "history", {
        validate,
        payload: { movie_id: id, watched_at: watchedAt },
        idempotencyKey,
      });
    },

    async logEpisodeWatch(id, season, number, { watchedAt, signal } = {}) {
      validateWorkId(id);
      validateEpisodeCoordinates(season, number);
      return fetchJson(`${HISTORY_URL}/episodes/${id}/${season}/${number}`, signal, "history", {
        method: "PUT",
        payload: { watched_at: watchedAt },
      });
    },

    async historyPage(collection, { limit = 50, cursor, signal } = {}) {
      if (collection !== "movies" && collection !== "episodes") throw new TypeError("Invalid history collection.");
      return singlePage(`${HISTORY_URL}/${collection}`, "history", { limit, cursor, signal });
    },
    async ratingsPage({ target, limit = 50, cursor, signal } = {}) {
      if (target !== undefined) validateRatingTarget(target);
      return singlePage(RATINGS_URL, "ratings", { limit, cursor, signal, filters: { target } });
    },
    async watchlistPage({ type, anime, limit = 50, cursor, signal } = {}) {
      return singlePage(WATCHLIST_URL, "watchlist", { limit, cursor, signal, filters: { type, anime } });
    },
    async upNextPage({ limit = 20, cursor, signal } = {}) {
      return singlePage(UP_NEXT_URL, "up-next", { limit, cursor, signal, max: UP_NEXT_PAGE_LIMIT });
    },

    async *historyPages(collection, { signal } = {}) {
      if (collection !== "movies" && collection !== "episodes") {
        throw new TypeError("A movies or episodes history collection is required.");
      }
      const url = new URL(`${HISTORY_URL}/${collection}`);
      url.searchParams.set("limit", String(PAGE_LIMIT));
      yield* cursorPages(url, signal, "history", { rejectToken: true });
    },

    async *upNextPages({ signal } = {}) {
      const url = new URL(UP_NEXT_URL);
      url.searchParams.set("limit", String(UP_NEXT_PAGE_LIMIT));
      yield* cursorPages(url, signal, "up-next", { pageLimit: UP_NEXT_PAGE_LIMIT, rejectToken: true });
    },

    async *libraryPages({ type, status, anime, revisiting, signal, rejectToken = false } = {}) {
      const url = new URL(LIBRARY_URL);
      url.searchParams.set("limit", String(PAGE_LIMIT));
      for (const [name, value] of Object.entries({ type, status, anime, revisiting })) {
        if (value !== undefined) url.searchParams.set(name, String(value));
      }
      yield* cursorPages(url, signal, "library", { rejectToken });
    },

    async libraryPage({ type, status, anime, revisiting, cursor, limit = 50, signal } = {}) {
      if (cursor !== undefined && (typeof cursor !== "string" || !CURSOR_FORMAT.test(cursor))) {
        throw new TypeError("A valid library cursor is required.");
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_LIMIT) {
        throw new TypeError("A library limit between 1 and 200 is required.");
      }
      const url = new URL(LIBRARY_URL);
      url.searchParams.set("limit", String(limit));
      if (cursor !== undefined) url.searchParams.set("cursor", cursor);
      for (const [name, value] of Object.entries({ type, status, anime, revisiting })) {
        if (value !== undefined) url.searchParams.set(name, String(value));
      }
      const page = await readCursorPage(url, signal, "library", { pageLimit: limit });
      if (cursor !== undefined && page.next_cursor === cursor) throw protocolError("Refract returned a repeated library cursor.");
      return page;
    },

    async *watchlistPages({ type, anime, signal } = {}) {
      if (type !== undefined && type !== "movie" && type !== "show") {
        throw new TypeError("Watchlist type must be movie or show.");
      }
      if (anime !== undefined && typeof anime !== "boolean") {
        throw new TypeError("Watchlist anime must be a boolean.");
      }
      const url = new URL(WATCHLIST_URL);
      url.searchParams.set("limit", String(PAGE_LIMIT));
      if (type !== undefined) url.searchParams.set("type", type);
      if (anime !== undefined) url.searchParams.set("anime", String(anime));
      yield* cursorPages(url, signal, "watchlist", { rejectToken: true });
    },

    async addToWatchlist(id, { signal } = {}) {
      validateWorkId(id);
      const item = await fetchJson(`${WATCHLIST_URL}/${id}`, signal, "watchlist", {
        method: "PUT",
        successStatuses: [200, 201],
      });
      validateLibraryEntry(item, id);
      if (item.status !== "planned") {
        throw protocolError("Refract returned an invalid watchlist status.");
      }
      return item;
    },

    async removeFromWatchlist(id, { signal } = {}) {
      validateWorkId(id);
      await fetchJson(`${WATCHLIST_URL}/${id}`, signal, "watchlist", {
        method: "DELETE",
        successStatuses: [204],
      });
    },

    async stats({ signal } = {}) {
      const body = await fetchJson(STATS_URL, signal, "stats");
      if (containsSecret(JSON.stringify(body))) {
        throw protocolError("Refract returned an invalid stats response.");
      }
      return body;
    },

    async calendar({ start, days, signal } = {}) {
      const url = new URL(CALENDAR_URL);
      if (start !== undefined) url.searchParams.set("start", start);
      if (days !== undefined) url.searchParams.set("days", String(days));

      const body = await fetchJson(url.href, signal, "calendar");
      if (containsSecret(JSON.stringify(body))) {
        throw protocolError("Refract returned an invalid calendar response.");
      }
      return body;
    },

    containsCredential,

    assertShareableListMetadata({ id, name, description, idempotencyKey }) {
      if ([id, name, description].some((value) =>
        containsCredential(value) || (typeof value === "string" && containsIdempotencyKey(value, idempotencyKey)))) {
        throw new RefractError("List metadata contains a credential or idempotency key.", { code: "INVALID_LIST_METADATA" });
      }
    },

    async createList({ name, description, visibility, idempotencyKey, signal, validate } = {}) {
      validateListFields({ name, description, visibility }, { requireName: true });
      if (idempotencyKey !== undefined && (typeof idempotencyKey !== "string" || !IDEMPOTENCY_KEY_FORMAT.test(idempotencyKey))) {
        throw new TypeError("A valid UUID idempotency key is required.");
      }
      return idempotentPost(LISTS_URL, signal, "lists", {
        validate,
        payload: { name, description, visibility },
        idempotencyKey,
        successStatuses: [201],
        conflictDetails: ["duplicate_list_name"],
      });
    },

    async updateList(id, { name, description, visibility, signal } = {}) {
      validateListId(id);
      validateListFields({ name, description, visibility });
      const list = await fetchJson(`${LISTS_URL}/${id}`, signal, "lists", {
        method: "PATCH",
        payload: { name, description, visibility },
        successStatuses: [200],
        conflictDetails: ["duplicate_list_name"],
      });
      if (list?.id !== id) throw protocolError("Refract returned an invalid list.");
      return list;
    },

    async deleteList(id, { signal } = {}) {
      validateListId(id);
      await fetchJson(`${LISTS_URL}/${id}`, signal, "lists", { method: "DELETE", successStatuses: [204] });
    },

    async reorderList(id, ids, { signal, beforeRetry } = {}) {
      validateListId(id);
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20000 || new Set(ids).size !== ids.length) {
        throw new TypeError("Between 1 and 20000 unique Refract work ids are required.");
      }
      ids.forEach(validateWorkId);
      await fetchJson(`${LISTS_URL}/${id}/order`, signal, "lists", {
        method: "PUT", payload: { ids }, successStatuses: [204], conflictDetails: ["stale_item_set"], beforeRetry,
      });
    },

    async lists(options) {
      return fetchListPage(LISTS_URL, options);
    },

    async listItems(id, options) {
      validateListId(id);
      return fetchListPage(`${LISTS_URL}/${id}/items`, options);
    },

    async modifyListItem(id, itemId, action, { signal, beforeRetry } = {}) {
      validateListId(id);
      validateWorkId(itemId);
      if (!["add", "remove"].includes(action)) throw new TypeError("Invalid list item action.");
      const add = action === "add";
      return fetchJson(`${LISTS_URL}/${id}/items/${itemId}`, signal, "lists", {
        method: add ? "PUT" : "DELETE",
        successStatuses: add ? [200, 201] : [204],
        conflictDetails: add ? ["ITEM_ALREADY_IN_LIST"] : undefined,
        beforeRetry,
      });
    },

    async gameLibraryPage({ status, limit = 50, cursor, signal } = {}) {
      if (status !== undefined && !GAME_LIBRARY_STATUSES.includes(status)) throw new TypeError("Invalid game library status.");
      return singlePage(GAME_LIBRARY_URL, "games library", { limit, cursor, signal, filters: { status } });
    },

    async *gameLibraryPages({ signal } = {}) {
      const url = new URL(GAME_LIBRARY_URL);
      url.searchParams.set("limit", String(PAGE_LIMIT));
      yield* cursorPages(url, signal, "games library", { rejectToken: true });
    },

    async gamePage(collection, { listId, limit = 50, cursor, signal } = {}) {
      return singlePage(gameCollectionUrl(collection, listId), "games " + collection, { limit, cursor, signal });
    },

    async *gamePages(collection, { listId, signal } = {}) {
      const url = new URL(gameCollectionUrl(collection, listId));
      url.searchParams.set("limit", String(PAGE_LIMIT));
      yield* cursorPages(url, signal, "games " + collection, { rejectToken: true });
    },

    async setGameStatus(id, { status, signal, beforeRetry, validate }) {
      validateWorkId(id);
      if (!GAME_LIBRARY_STATUSES.includes(status)) throw new TypeError("Invalid game library status.");
      return gameWrite(GAME_LIBRARY_URL + "/" + id, signal, {
        method: "PUT", payload: { status }, successStatuses: [200, 201], beforeRetry, validate,
      });
    },

    async removeGameFromLibrary(id, { signal, beforeRetry }) {
      validateWorkId(id);
      return gameWrite(GAME_LIBRARY_URL + "/" + id, signal, { method: "DELETE", successStatuses: [204], beforeRetry });
    },

    async setGamePlay(id, payload, { signal, beforeRetry, validate }) {
      validateWorkId(id);
      return gameWrite(GAME_LIBRARY_URL + "/" + id + "/play", signal, {
        method: "PUT", payload, successStatuses: [200, 201], beforeRetry, validate, conflictDetails: ["not_in_library", "unknown_run"],
      });
    },

    async logGameSession(payload, { idempotencyKey, signal, beforeRetry, validate }) {
      validateWorkId(payload.game_id);
      if (typeof idempotencyKey !== "string" || !IDEMPOTENCY_KEY_FORMAT.test(idempotencyKey)) throw new TypeError("Invalid idempotency key.");
      return idempotentPost(GAME_SESSIONS_URL, signal, "game sessions", {
        payload, idempotencyKey, beforeRetry, validate, successStatuses: [200, 201],
        conflictDetails: ["not_in_library", "unknown_run", "day_full"],
      });
    },

    async changeGameRating(id, payload, { signal, beforeRetry, validate }) {
      validateWorkId(id);
      return gameWrite(GAME_RATINGS_URL + "/" + id, signal, {
        method: payload === undefined ? "DELETE" : "PUT", payload,
        successStatuses: payload === undefined ? [204] : [200, 201], beforeRetry, validate,
      });
    },

    async changeListGame(listId, id, action, { signal, beforeRetry, validate }) {
      validateWorkId(id);
      const add = action === "add";
      if (!add && action !== "remove") throw new TypeError("Invalid list game action.");
      return gameWrite(gameCollectionUrl("list_games", listId) + "/" + id, signal, {
        method: add ? "PUT" : "DELETE", successStatuses: add ? [200, 201] : [204],
        beforeRetry, validate, conflictDetails: ["ITEM_ALREADY_IN_LIST"],
      });
    },

    async gameLibraryEntry(id, { signal } = {}) {
      validateWorkId(id);
      const item = await fetchJson(GAME_LIBRARY_URL + "/" + id, signal, "games library");
      if (item?.type !== "game" || item.ids?.refract !== id || containsSecret(JSON.stringify(item))) {
        throw protocolError("Refract returned an invalid game library entry.");
      }
      return item;
    },

    async libraryEntry(id, { signal } = {}) {
      validateWorkId(id);
      const item = await fetchJson(`${LIBRARY_URL}/${id}`, signal, "library");
      validateLibraryEntry(item, id);
      if (containsSecret(JSON.stringify(item))) {
        throw protocolError("Refract returned an invalid library entry.");
      }
      return item;
    },

    async resolveGame(idType, id, { signal } = {}) {
      const valid = idType === 'rmdb' ? IDEMPOTENCY_KEY_FORMAT.test(id) :
        (idType === 'steam' || idType === 'igdb') && /^\d{1,36}$/.test(id);
      if (typeof id !== 'string' || !valid) throw new TypeError('Invalid game external identifier.');
      const url = new URL(SEARCH_URL + '/' + idType + '/' + id);
      url.searchParams.set('type', 'game');
      return searchExternal(url, signal, 'game');
    },

    async searchByExternalId(idType, id, type, { signal } = {}) {
      if (!['tmdb', 'imdb', 'tvdb'].includes(idType)) throw new TypeError('A supported Refract external id type is required.');
      if (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,36}$/.test(id)) throw new TypeError('A valid external id is required.');
      if (type !== 'movie' && type !== 'show') throw new TypeError('External search type must be movie or show.');
      if (idType === 'tvdb' && type !== 'show') throw new TypeError('TheTVDB ids are supported for shows only.');
      if ((idType === 'tmdb' || idType === 'tvdb') && !/^\d+$/.test(id)) throw new TypeError('TMDB and TheTVDB ids must be numeric.');
      if (idType === 'imdb' && !/^tt\d+$/.test(id)) throw new TypeError('IMDb ids must start with tt and contain digits.');
      const url = new URL(`${SEARCH_URL}/${encodeURIComponent(idType)}/${encodeURIComponent(id)}`);
      url.searchParams.set('type', type);
      return searchExternal(url, signal, type);
    },

    async removeMovieWatch(playId, { signal } = {}) {
      if (typeof playId !== "string" || !REFRACT_ID_FORMAT.test(playId)) {
        throw new TypeError("A valid Refract movie play id is required.");
      }
      await fetchJson(`${HISTORY_URL}/movies/${playId}`, signal, "history", {
        method: "DELETE",
        successStatuses: [204],
        conflictDetails: ["remove_rewatches_first", "unlisted_rewatches"],
      });
    },

    async removeEpisodeWatch(showId, season, number, { signal } = {}) {
      validateWorkId(showId);
      validateEpisodeCoordinates(season, number);
      await fetchJson(`${HISTORY_URL}/episodes/${showId}/${season}/${number}`, signal, "history", {
        method: "DELETE",
        successStatuses: [204],
      });
    },

    async removeFromLibrary(id, { signal, beforeRetry } = {}) {
      validateWorkId(id);
      await fetchJson(`${LIBRARY_URL}/${id}`, signal, "library", {
        method: "DELETE",
        successStatuses: [204],
        beforeRetry,
      });
    },

    async setStatus(id, { status, signal } = {}) {
      validateWorkId(id);
      if (!LIBRARY_STATUSES.includes(status)) {
        throw new TypeError("A valid Refract library status is required.");
      }

      const item = await fetchJson(`${LIBRARY_URL}/${id}`, signal, "library", {
        method: "PUT",
        payload: { status },
      });
      validateLibraryEntry(item, id);
      if (item.status !== status || (item.type === "movie" && item.status === "up_to_date")) {
        throw protocolError("Refract returned an invalid library status.");
      }

      return item;
    },

    ratingsPages,

    async removeRating(id, { target, season, number, signal } = {}) {
      const url = ratingUrl(id, target, season, number);
      await fetchJson(url, signal, "ratings", { method: "DELETE", successStatuses: [204] });
    },

    async setRating(id, { target, value, visibility, season, number, signal } = {}) {
      validateWorkId(id);
      validateRatingTarget(target);
      if (!Number.isInteger(value) || value < 1 || value > 10) {
        throw new TypeError("An integer rating value between 1 and 10 is required.");
      }
      if (visibility !== undefined && visibility !== "public" && visibility !== "followers" && visibility !== "private") {
        throw new TypeError("Rating visibility must be public, followers or private.");
      }

      const url = ratingUrl(id, target, season, number);

      return fetchJson(url, signal, "ratings", {
        method: "PUT",
        payload: { value, visibility },
      });
    },

    async ratingForWork(id, target, { signal } = {}) {
      if (target !== "movie" && target !== "show") {
        throw new TypeError("A movie or show rating target is required.");
      }
      for await (const items of ratingsPages({ target, signal })) {
        const rating = items.find((item) => item?.target === target && item.work?.ids?.refract === id);
        if (rating) {
          if (!Number.isInteger(rating.value) || rating.value < 1 || rating.value > 10) {
            throw protocolError("Refract returned an invalid rating value.");
          }
          return rating.value;
        }
      }
      return null;
    },
  };
}
