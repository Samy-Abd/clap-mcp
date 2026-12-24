import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, token } from "./fixtures/stdio-client.js";
import { failed } from './fixtures/error-body.js';

const id = "m_watchlist";
const add = { id, action: "add" };
const remove = { id, action: "remove" };
const timeout = 10000;
const capabilities = { elicitation: { form: {} } };

function setWatchlist(client, args, retry, options) {
  return client.callTool({ name: "set_watchlist", arguments: args, ...retry }, options);
}

function assertForm(params, target = id) {
  assert.equal(params.mode, "form");
  assert.ok(params.message.includes(target));
  assert.match(params.message, /enlève l’entrée de statut planned de la bibliothèque/);
  assert.match(params.message, /statut est différent de planned.*note, une critique ou un visionnage/);
  assert.match(params.message, /Confirmez-vous/);
  assert.ok(!params.requestedSchema.required?.includes("confirm"));
  assert.equal(params.requestedSchema.properties.confirm.type, "boolean");
  assert.equal(params.requestedSchema.properties.confirm.default, undefined);
}

function approve({ params }) {
  assertForm(params);
  return { action: "accept", content: { confirm: true } };
}

function readResult(result, isError = false) {
  assert.equal(Boolean(result.isError), isError, result.content[0]?.text);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

test("set_watchlist publishes its strict input schema and rejects invalid arguments",
  { timeout }, async (t) => {
    const client = await connect(t, "set-watchlist-validation");
    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === "set_watchlist");
    assert.ok(tool);
    assert.match(tool.description, /library:write/);
    assert.match(tool.description, /aperçu.*accord explicite/);
    assert.deepEqual(tool.annotations, {
      readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true,
    });

    const { properties, required, additionalProperties } = tool.inputSchema;
    assert.deepEqual(Object.keys(properties).sort(), ["action", "id"]);
    assert.deepEqual([...required].sort(), ["action", "id"]);
    assert.equal(additionalProperties, false);
    assert.equal(properties.id.type, "string");
    assert.deepEqual([properties.id.minLength, properties.id.maxLength], [1, 64]);
    assert.equal(properties.id.pattern, "^[A-Za-z0-9_-]+$");
    assert.deepEqual([...properties.action.enum].sort(), ["add", "remove"]);

    for (const args of [
      { action: "add" },
      { id },
      { ...add, id: "" },
      { ...add, id: 123 },
      { ...add, id: "m/a" },
      { ...add, id: "A".repeat(65) },
      { ...add, action: "delete" },
      { ...add, action: null },
      { ...remove, confirm: true },
      { ...remove, confirm: false },
      { ...remove, confirm: "true" },
      { ...remove, confirm: null },
      { ...add, status: "planned" },
    ]) {
      const result = await setWatchlist(client, args);
      assert.equal(result.isError, true, JSON.stringify(args));
      assert.match(result.content[0].text, /invalid arguments|validation error/i, JSON.stringify(args));
    }

    for (const boundaryId of ["A", "A_0-".repeat(16)]) {
      const { data } = readResult(await setWatchlist(client, { ...add, id: boundaryId }));
      assert.equal(data.ids.refract, boundaryId);
    }
  });

test("set_watchlist refuses removal without a compatible legacy stdio client",
  { timeout }, async (t) => {
    const client = await connect(t, "set-watchlist-validation");
    const refused = await setWatchlist(client, remove);
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /did not declare the required capability/);

    // The fixture expects this valid call to be the first fetch in the process.
    const boundaryId = "A";
    const result = readResult(await setWatchlist(client, { ...add, id: boundaryId }));
    assert.equal(result.data.ids.refract, boundaryId);
  });

test("set_watchlist retries after Retry-After and removes with bodyless 204 after legacy stdio approval",
  { timeout }, async (t) => {
    let prompts = 0;
    const client = await connect(t, "set-watchlist", {
      options: { capabilities },
      onElicit(request) {
        prompts++;
        return approve(request);
      },
    });
    const { data: created } = readResult(await setWatchlist(client, add));
    assert.deepEqual([created.type, created.ids.refract, created.status], ["movie", id, "planned"]);
    assert.deepEqual(readResult(await setWatchlist(client, add)).data, created);

    assert.equal(prompts, 0);
    const removed = { data: { ...remove, on_watchlist: false } };
    assert.deepEqual(readResult(await setWatchlist(client, remove)), removed);
    assert.deepEqual(readResult(await setWatchlist(client, remove)), removed);
    // The fixture expects both DELETE requests, including when the entry was already absent.
    assert.deepEqual(readResult(await setWatchlist(client, add)).data, created);
    assert.equal(prompts, 2);
  });

test("set_watchlist preserves Refract conflict details and rejects inconsistent success responses",
  { timeout }, async (t) => {
    const client = await connect(t, "set-watchlist-errors", {
      options: { capabilities },
      onElicit: () => ({ action: "accept", content: { confirm: true } }),
    });
    for (const [args, expected] of [
      [{ ...add, id: "m_conflict" }, { code: "IN_LIBRARY", request_id: "set-watchlist/add-409" }],
      [{ ...remove, id: "m_conflict" }, { code: "IN_LIBRARY", request_id: "set-watchlist/remove-409" }],
      [{ ...add, id: "m_wrong_id" }, { code: "INVALID_RESPONSE" }],
      [{ ...add, id: "m_wrong_status" }, { code: "INVALID_RESPONSE" }],
      [{ ...remove, id: "m_wrong_delete_status" }, { code: "INVALID_RESPONSE" }],
    ]) {
      assert.deepEqual(readResult(await setWatchlist(client, args), true), failed(expected), JSON.stringify(args));
    }
  });

test("set_watchlist checks modern stdio approvals before any DELETE and accepts only one concurrent resume",
  { timeout }, async (t) => {
    const client = await connect(t, "set-watchlist-continuations", {
      options: {
        versionNegotiation: { mode: { pin: "2026-07-28" } },
        capabilities,
        inputRequired: { autoFulfill: false },
      },
    });
    const key = "confirm_watchlist_removal";
    const acceptance = { action: "accept", content: { confirm: true } };
    async function preview() {
      const result = await setWatchlist(client, remove, undefined, { allowInputRequired: true });
      assert.equal(result.resultType, "input_required");
      assert.match(result.requestState, /^[a-f0-9-]{36}$/);
      assert.deepEqual(Object.keys(result.inputRequests), [key]);
      assert.equal(result.inputRequests[key].method, "elicitation/create");
      assertForm(result.inputRequests[key].params);
      assert.ok(!JSON.stringify(result).includes(token));
      return result.requestState;
    }
    function resume(requestState, response = acceptance, args = remove) {
      return setWatchlist(client, args, { requestState, inputResponses: { [key]: response } });
    }
    async function assertInvalid(response) {
      assert.equal(readResult(await response, true).code, "INVALID_CONFIRMATION");
    }

    await assertInvalid(resume(undefined));
    await assertInvalid(resume("00000000-0000-4000-8000-000000000000"));
    const expired = await preview();
    readResult(await setWatchlist(client, { ...add, id: "A" })); // Advances the fixture clock by ten minutes.
    await assertInvalid(resume(expired));
    for (const response of [
      { action: "decline" },
      { action: "cancel" },
      { action: "accept", content: {} },
      { action: "accept", content: { confirm: false } },
      { action: "accept", content: { confirm: "true" } },
      { action: "accept", content: { confirm: true, extra: true } },
    ]) {
      const state = await preview();
      await assertInvalid(resume(state, response));
      await assertInvalid(resume(state));
    }
    const state = await preview();
    await assertInvalid(resume(state, acceptance, { ...remove, id: "m_other" }));
    await assertInvalid(resume(state, acceptance, add));
    const outcomes = await Promise.all([resume(state), resume(state)]);
    const successes = outcomes.filter((result) => !result.isError);
    const failures = outcomes.filter((result) => result.isError);
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert.deepEqual(readResult(successes[0]), { data: { ...remove, on_watchlist: false } });
    await assertInvalid(failures[0]);
    await assertInvalid(resume(state));

    // Checks the strict fixture expected exactly the two PUT checkpoints and one DELETE.
    readResult(await setWatchlist(client, { ...add, id: "A" }));
  });

test("optional approval storage survives a real restart, isolates credentials and consumes once", { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "refract-approvals-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const options = { versionNegotiation: { mode: { pin: "2026-07-28" } }, capabilities, inputRequired: { autoFulfill: false } };
  const env = { MCP_APPROVAL_STATE_DIR: dir };
  const first = await connect(t, "set-watchlist-persistent", { options, env });
  const preview = await setWatchlist(first, remove, undefined, { allowInputRequired: true });
  assert.equal(preview.resultType, "input_required");
  const state = preview.requestState;
  await first.close();
  const files = await readdir(dir);
  assert.equal(files.length, 1);
  const disk = await readFile(join(dir, files[0]), "utf8");
  assert.ok(!disk.includes(token));
  assert.ok(!disk.includes(id));
  const resume = client => setWatchlist(client, remove, { requestState: state, inputResponses: { confirm_watchlist_removal: { action: "accept", content: { confirm: true } } } });
  const other = await connect(t, "set-watchlist-persistent", { options, env: { ...env, REFRACT_TOKEN: "another-account-token" } });
  assert.equal(readResult(await resume(other), true).code, "INVALID_CONFIRMATION");
  await other.close();
  const restarted = await connect(t, "set-watchlist-persistent", { options, env });
  assert.deepEqual(readResult(await resume(restarted)), { data: { ...remove, on_watchlist: false } });
  assert.equal(readResult(await resume(restarted), true).code, "INVALID_CONFIRMATION");
  const secondPreview = await setWatchlist(restarted, remove, undefined, { allowInputRequired: true });
  await restarted.close();
  const third = await connect(t, "set-watchlist-persistent", { options, env });
  const peer = await connect(t, "set-watchlist-persistent", { options, env });
  const retry = { requestState: secondPreview.requestState, inputResponses: { confirm_watchlist_removal: { action: "accept", content: { confirm: true } } } };
  const outcomes = await Promise.all([setWatchlist(third, remove, retry), setWatchlist(peer, remove, retry)]);
  assert.equal(outcomes.filter(result => !result.isError).length, 1);
  assert.equal(outcomes.filter(result => result.isError).length, 1);
});
