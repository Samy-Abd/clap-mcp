import { setTimeout as delay } from "node:timers/promises";

const LIBRARY_URL = "https://getrefract.app/v1/library";
const PAGE_LIMIT = 200;
const MAX_RETRY_WAIT_SECONDS = 60;
const CURSOR_FORMAT = /^[A-Za-z0-9_-]{1,512}$/;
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

function cancellationError() {
  return new RefractError("Refract library request cancelled.", { code: "REQUEST_CANCELLED" });
}

function protocolError(message) {
  return new RefractError(message, { code: "INVALID_RESPONSE" });
}

async function readJson(response, signal) {
  try {
    return await response.json();
  } catch {
    if (signal?.aborted) throw cancellationError();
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

  async function fetchPage(url, signal) {
    for (let attempt = 0; ; attempt += 1) {
      if (signal?.aborted) throw cancellationError();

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
        if (signal?.aborted) throw cancellationError();
        throw new RefractError("Unable to reach the Refract library API.", { code: "NETWORK_ERROR" });
      }

      const body = await readJson(response, signal);
      if (response.status === 200) return body;

      const retryAfter = response.headers.get("retry-after");
      const retryAfterSeconds = /^\d{1,6}$/.test(retryAfter) && retryAfter !== token
        ? Number(retryAfter)
        : undefined;
      if (response.status === 429 && attempt === 0 && retryAfterSeconds <= MAX_RETRY_WAIT_SECONDS) {
        try {
          await delay(retryAfterSeconds * 1000, undefined, { signal });
        } catch {
          throw cancellationError();
        }
        continue;
      }

      const { status } = response;
      const problemCode = safeProblemField(body?.code, token);
      const code = PROBLEM_CODE_FORMAT.test(problemCode ?? "") ? problemCode : "HTTP_ERROR";
      const requestId = safeProblemField(body?.request_id, token);
      throw new RefractError(`Refract library request failed (HTTP ${status}, ${code}).`, {
        status,
        code,
        requestId,
        retryAfterSeconds,
      });
    }
  }

  return {
    async *libraryPages({ type, status, anime, revisiting, signal } = {}) {
      const seenCursors = new Set();
      const url = new URL(LIBRARY_URL);
      url.searchParams.set("limit", String(PAGE_LIMIT));
      for (const [name, value] of Object.entries({ type, status, anime, revisiting })) {
        if (value !== undefined) url.searchParams.set(name, String(value));
      }

      for (;;) {
        const page = await fetchPage(url.href, signal);
        if (!Array.isArray(page?.data) || page.data.length > PAGE_LIMIT) {
          throw protocolError("Refract returned an invalid library page.");
        }

        const nextCursor = page.next_cursor;
        const canContinue = typeof nextCursor === "string" && CURSOR_FORMAT.test(nextCursor);
        if (page.has_more !== canContinue || (nextCursor !== null && !canContinue)) {
          throw protocolError("Refract returned invalid library pagination.");
        }
        if (seenCursors.has(nextCursor)) {
          throw protocolError("Refract returned a repeated library cursor.");
        }

        yield page.data;
        if (nextCursor === null) return;
        seenCursors.add(nextCursor);
        url.searchParams.set("cursor", nextCursor);
      }
    },
  };
}
