import { setTimeout as delay } from "node:timers/promises";

const LIBRARY_URL = "https://getrefract.app/v1/library";
const RATINGS_URL = "https://getrefract.app/v1/ratings";
const HISTORY_URL = "https://getrefract.app/v1/history";
const PAGE_LIMIT = 200;
const MAX_RETRY_WAIT_SECONDS = 60;
const CURSOR_FORMAT = /^[A-Za-z0-9_-]{1,512}$/;
const WORK_ID_FORMAT = /^[A-Za-z0-9_-]{1,64}$/;
const PROBLEM_CODE_FORMAT = /^[A-Z][A-Z0-9_]{0,127}$/;

export class RefractError extends Error {
  constructor(message, { status, code, requestId, retryAfterSeconds } = {}) {
    super(message);
    this.name = "RefractError";
    this.code = code;
    if (status !== undefined) this.status = status;
    if (requestId !== undefined) this.requestId = requestId;
    if (retryAfterSeconds !== undefined) this.retryAfterSeconds = retryAfterSeconds;
  }
}

function cancellationError(resource) {
  return new RefractError(`Refract ${resource} request cancelled.`, { code: "REQUEST_CANCELLED" });
}

function protocolError(message) {
  return new RefractError(message, { code: "INVALID_RESPONSE" });
}

async function readJson(response, signal, resource) {
  try {
    return await response.json();
  } catch {
    if (signal?.aborted) throw cancellationError(resource);
    return undefined;
  }
}

function safeProblemField(value, token) {
  if (typeof value === "string" && !value.includes(token)) {
    return value;
  }
}

export function createRefractClient({ token, fetchImpl = globalThis.fetch }) {
  if (typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token)) {
    throw new TypeError("A valid Refract bearer token is required.");
  }

  async function fetchJson(url, signal, resource) {
    for (let attempt = 0; ; attempt += 1) {
      if (signal?.aborted) throw cancellationError(resource);

      let response;
      try {
        response = await fetchImpl(url, {
          method: "GET",
          headers: {
            authorization: `Bearer ${token}`,
            accept: "application/json, application/problem+json",
          },
          redirect: "error",
          signal,
        });
      } catch {
        if (signal?.aborted) throw cancellationError(resource);
        throw new RefractError(`Unable to reach the Refract ${resource} API.`, { code: "NETWORK_ERROR" });
      }

      const body = await readJson(response, signal, resource);
      if (response.status === 200) return body;

      const retryAfter = response.headers.get("retry-after");
      const retryAfterSeconds = /^\d{1,6}$/.test(retryAfter) && retryAfter !== token
        ? Number(retryAfter)
        : undefined;
      if (response.status === 429 && attempt === 0 && retryAfterSeconds <= MAX_RETRY_WAIT_SECONDS) {
        try {
          await delay(retryAfterSeconds * 1000, undefined, { signal });
        } catch {
          throw cancellationError(resource);
        }
        continue;
      }

      const { status } = response;
      const problemCode = safeProblemField(body?.code, token);
      const code = PROBLEM_CODE_FORMAT.test(problemCode ?? "") ? problemCode : "HTTP_ERROR";
      const requestId = safeProblemField(body?.request_id, token);
      throw new RefractError(`Refract ${resource} request failed (HTTP ${status}, ${code}).`, {
        status,
        code,
        requestId,
        retryAfterSeconds,
      });
    }
  }

  async function* cursorPages(url, signal, resource) {
    const seenCursors = new Set();

    for (;;) {
      const page = await fetchJson(url.href, signal, resource);
      if (!Array.isArray(page?.data) || page.data.length > PAGE_LIMIT) {
        throw protocolError(`Refract returned an invalid ${resource} page.`);
      }

      const nextCursor = page.next_cursor;
      const canContinue = typeof nextCursor === "string" && CURSOR_FORMAT.test(nextCursor);
      if (page.has_more !== canContinue || (nextCursor !== null && !canContinue)) {
        throw protocolError(`Refract returned invalid ${resource} pagination.`);
      }
      if (seenCursors.has(nextCursor)) {
        throw protocolError(`Refract returned a repeated ${resource} cursor.`);
      }

      yield page.data;
      if (nextCursor === null) return;
      seenCursors.add(nextCursor);
      url.searchParams.set("cursor", nextCursor);
    }
  }

  async function* ratingsPages({ target, signal } = {}) {
    const url = new URL(RATINGS_URL);
    if (target !== undefined) {
      if (target !== "show" && target !== "movie" && target !== "episode") {
        throw new TypeError("A show, movie or episode rating target is required.");
      }
      url.searchParams.set("target", target);
    }
    url.searchParams.set("limit", String(PAGE_LIMIT));
    yield* cursorPages(url, signal, "ratings");
  }

  return {
    async *historyPages(collection, { signal } = {}) {
      if (collection !== "movies" && collection !== "episodes") {
        throw new TypeError("A movies or episodes history collection is required.");
      }
      const url = new URL(`${HISTORY_URL}/${collection}`);
      url.searchParams.set("limit", String(PAGE_LIMIT));
      yield* cursorPages(url, signal, "history");
    },

    async *libraryPages({ type, status, anime, revisiting, signal } = {}) {
      const url = new URL(LIBRARY_URL);
      url.searchParams.set("limit", String(PAGE_LIMIT));
      for (const [name, value] of Object.entries({ type, status, anime, revisiting })) {
        if (value !== undefined) url.searchParams.set(name, String(value));
      }
      yield* cursorPages(url, signal, "library");
    },

    async libraryEntry(id, { signal } = {}) {
      if (typeof id !== "string" || !WORK_ID_FORMAT.test(id)) {
        throw new TypeError("A valid Refract work id is required.");
      }
      const item = await fetchJson(`${LIBRARY_URL}/${id}`, signal, "library");
      if ((item?.type !== "movie" && item?.type !== "show") || item.ids?.refract !== id) {
        throw protocolError("Refract returned an invalid library entry.");
      }
      return item;
    },

    ratingsPages,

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
