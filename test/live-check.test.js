import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runLiveCheck } from "../scripts/live-check.js";
import { token } from "./fixtures/stdio-client.js";

const serverArgs = ["--import", "./test/fixtures/live-check-fetch.js", "src/index.js"];
const secrets = ["Titre Fictif Secret", "Film Fictif Secret", "s_fake1", "m_fake1", "head_fake_cursor", "next_fake_cursor", token];

async function check(t, scenario, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "refract-live-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const logPath = join(dir, "fetch.jsonl");
  const lines = [];
  const code = await runLiveCheck({
    env: { ...process.env, REFRACT_TOKEN: token, REFRACT_TEST_SCENARIO: scenario, LIVE_CHECK_FETCH_LOG: logPath, ...env },
    serverArgs,
    write: (line) => lines.push(line),
  });
  const requests = existsSync(logPath)
    ? readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
    : [];
  return { code, lines, output: lines.join("\n"), requests };
}

function lineFor(lines, name) {
  return lines.find((line) => line.split(/\s+/).includes(name) || line.includes(` ${name} `)) ?? "";
}

test("live check reports every read tool as OK without printing personal data or the token", { timeout: 60000 }, async (t) => {
  const { code, lines, output, requests } = await check(t, "live-ok");

  assert.equal(code, 0);
  for (const name of ["get_library", "get_library_entry", "search_library", "get_history", "get_ratings", "get_up_next", "get_watchlist", "get_stats", "get_analytics", "get_calendar", "get_lists", "get_list_items", "export_data"]) {
    assert.match(lineFor(lines, name), /^OK /, name);
  }
  assert.match(lineFor(lines, "get_changes (head)"), /^OK /);
  assert.match(lineFor(lines, "get_changes (page)"), /^OK /);
  assert.match(lines.at(-1), /^Total: 15 OK, 0 SKIPPED, 0 FAILED \(\d+\.\d s\)\.$/);
  for (const secret of secrets) assert.ok(!output.includes(secret), "la sortie contient une valeur sensible");

  assert.ok(requests.length > 0);
  assert.ok(requests.every((request) => request.method === "GET"), "une requête non GET a été envoyée");
  assert.ok(requests.some((request) => request.path === "/v1/library/s_fake1"));
  assert.ok(!requests.some((request) => request.path.startsWith("/v1/search")), "search_library a utilisé un identifiant externe");
});

test("live check ignores entry tools when the library is empty and still exits 0", { timeout: 60000 }, async (t) => {
  const { code, lines } = await check(t, "live-empty");

  assert.equal(code, 0);
  assert.equal(lineFor(lines, "get_library_entry"), "SKIPPED get_library_entry  empty library, nothing to read");
  assert.equal(lineFor(lines, "search_library"), "SKIPPED search_library     empty library, nothing to read");
  assert.match(lineFor(lines, "get_library"), /^OK .*0 item\(s\)/);
  assert.match(lines.at(-1), /^Total: 13 OK, 2 SKIPPED, 0 FAILED/);
});

test("live check reports a missing scope with its code, request id and the scope to add", { timeout: 60000 }, async (t) => {
  const { code, lines, output } = await check(t, "live-scope");

  assert.equal(code, 1);
  const failure = lineFor(lines, "get_library");
  assert.match(failure, /^FAILED /);
  assert.match(failure, /INSUFFICIENT_SCOPE/);
  assert.match(failure, /request_id fake\/scope-library/);
  assert.match(failure, /scope to add: library:read/);
  assert.match(lineFor(lines, "get_library_entry"), /^SKIPPED .*get_library failed, nothing to read$/);
  assert.match(lines.at(-1), /^Total: 11 OK, 2 SKIPPED, 2 FAILED/);
  assert.ok(!output.includes(token));
});

test("live check stops before starting the server when REFRACT_TOKEN is missing", { timeout: 30000 }, async (t) => {
  const { code, lines, requests } = await check(t, "live-ok", { REFRACT_TOKEN: "   " });

  assert.equal(code, 1);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /REFRACT_TOKEN is missing/);
  assert.equal(requests.length, 0);
});
