import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { exerciseStatusApproval, statusApprovalOptions } from './fixtures/set-status-approval.js';
import { failed } from './fixtures/error-body.js';

const movie = { id: "m_a", status: "planned" };
const timeout = 10000;

function setStatus(client, args) {
  return client.callTool({ name: "set_status", arguments: args });
}

function readResult(result, isError = false) {
  assert.equal(Boolean(result.isError), isError, result.content[0]?.text);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

test('set_status validates exact one-use movie and unknown approvals over modern stdio', { timeout }, async t => {
  const client = await connect(t, 'status-approval-modern', { options: statusApprovalOptions });
  await exerciseStatusApproval(client, token);
});

test('set_status refuses a movie completion when legacy stdio lacks form support', { timeout }, async t => {
  const client = await connect(t, 'set-status');
  readResult(await setStatus(client, movie));
  const result = await setStatus(client, { ...movie, status: 'completed' });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /did not declare the required capability/);
});

test("set_status publishes a strict input schema and rejects invalid arguments before calling Refract",
  { timeout }, async (t) => {
    const client = await connect(t, "set-status-invalid");
    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === "set_status");
    assert.ok(tool);
    assert.match(tool.description, /library:write/);
    assert.match(tool.description, /completed.*premier visionnage/);
    assert.deepEqual(tool.annotations, {
      readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true,
    });

    const { properties, required, additionalProperties } = tool.inputSchema;
    assert.deepEqual(Object.keys(properties).sort(), ["id", "status"]);
    assert.deepEqual([...required].sort(), ["id", "status"]);
    assert.equal(additionalProperties, false);
    assert.deepEqual([properties.id.minLength, properties.id.maxLength], [1, 64]);
    assert.equal(properties.id.pattern, "^[A-Za-z0-9_-]+$");
    assert.deepEqual([...properties.status.enum].sort(), [
      "completed", "dropped", "in_progress", "on_hold", "planned", "up_to_date",
    ]);

    for (const args of [
      { status: "planned" },
      { id: "m_a" },
      { ...movie, id: "" },
      { ...movie, id: "m/a" },
      { ...movie, id: "m".repeat(65) },
      { ...movie, status: null },
      { ...movie, status: "watchlist" },
      { ...movie, type: "movie" },
    ]) {
      const result = await setStatus(client, args);
      assert.equal(result.isError, true, JSON.stringify(args));
      assert.match(result.content[0].text, /invalid arguments|validation error/i, JSON.stringify(args));
    }
  });

test("set_status creates and updates library entries over stdio and retries a rate-limited write",
  { timeout }, async (t) => {
    const client = await connect(t, "set-status", {
      options: { capabilities: { elicitation: { form: {} } } },
      onElicit({ params }) {
        assert.match(params.message, /ID m_a.*statut completed/);
        assert.match(params.message, /premier visionnage/);
        return { action: 'accept', content: { confirm: true } };
      },
    });
    const planned = readResult(await setStatus(client, movie)).data;
    assert.deepEqual(
      [planned.type, planned.ids.refract, planned.status, planned.progress],
      ["movie", movie.id, "planned", null],
    );

    const completion = { ...movie, status: "completed" };
    const completed = readResult(await setStatus(client, completion)).data;
    assert.deepEqual(completed, { ...planned, status: "completed" });
    assert.deepEqual(readResult(await setStatus(client, completion)).data, completed);

    const anime = readResult(await setStatus(client, { id: "s_a", status: "up_to_date" })).data;
    assert.deepEqual(
      [anime.type, anime.ids.refract, anime.is_anime, anime.status, anime.progress.watched_episodes],
      ["show", "s_a", true, "up_to_date", 2],
    );
  });

test("set_status forwards Refract problems and rejects inconsistent library entries",
  { timeout }, async (t) => {
    const client = await connect(t, "set-status-errors");
    for (const [args, expected] of [
      [{ ...movie, status: "up_to_date" }, { code: "WRITE_REFUSED", request_id: "set-status/request-422" }],
      [{ ...movie, id: "m_denied" }, { code: "INSUFFICIENT_SCOPE", request_id: "set-status/request-403" }],
      [{ ...movie, id: "m_missing" }, { code: "NOT_FOUND", request_id: "set-status/request-404" }],
      [{ ...movie, id: "m_conflict" }, { code: "CONFLICT", request_id: "set-status/request-409" }],
      [{ ...movie, id: "m_wrong_id" }, { code: "INVALID_RESPONSE" }],
      [{ ...movie, id: "m_wrong_status" }, { code: "INVALID_RESPONSE" }],
      [{ ...movie, id: "m_rate_limit" }, {
        code: "RATE_LIMITED", request_id: "set-status/request-429", retry_after_seconds: 120,
      }],
    ]) {
      assert.deepEqual(readResult(await setStatus(client, args), true), failed(expected), JSON.stringify(args));
    }
  });
