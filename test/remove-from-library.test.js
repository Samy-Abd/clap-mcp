import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";

const id = "m_remove";
const timeout = 10000;

function removeFromLibrary(client, args) {
  return client.callTool({ name: "remove_from_library", arguments: args });
}

function readResult(result, isError = false) {
  assert.equal(Boolean(result.isError), isError, result.content[0]?.text);
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}

async function preview(client, workId = id) {
  const { data } = readResult(await removeFromLibrary(client, { id: workId }));
  assert.equal(data.id, workId);
  assert.equal(data.confirmation_required, true);
  assert.match(data.confirmation_id, /^.{1,64}$/);
  return { id: workId, confirm: true, confirmation_id: data.confirmation_id };
}

async function assertInvalidConfirmation(client, args) {
  const { code, message } = readResult(await removeFromLibrary(client, args), true);
  assert.equal(code, "INVALID_CONFIRMATION");
  assert.match(message, /nouvel aperçu.*confirmer le retrait/);
}

async function verifyFetches(client) {
  // The stats fixture answers only if all previous fetches matched the scenario.
  readResult(await client.callTool({ name: "get_stats", arguments: {} }));
}

test("remove_from_library publishes its strict input schema and validates before fetching",
  { timeout }, async (t) => {
    const client = await connect(t, "remove-from-library-validation");
    const { tools } = await client.listTools();
    const tool = tools.find(({ name }) => name === "remove_from_library");
    assert.ok(tool);
    for (const scope of ["library:write", "history:write", "ratings:write"]) {
      assert.ok(tool.description.includes(scope));
    }
    assert.deepEqual(tool.annotations, {
      readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true,
    });

    const { properties, required, additionalProperties } = tool.inputSchema;
    assert.deepEqual(Object.keys(properties).sort(), ["confirm", "confirmation_id", "id"]);
    assert.deepEqual(required, ["id"]);
    assert.equal(additionalProperties, false);
    assert.equal(properties.id.type, "string");
    assert.deepEqual([properties.id.minLength, properties.id.maxLength], [1, 64]);
    assert.equal(properties.id.pattern, "^[A-Za-z0-9_-]+$");
    assert.equal(properties.confirm.type, "boolean");
    assert.equal(properties.confirm.default, false);
    assert.equal(properties.confirmation_id.type, "string");
    assert.equal(properties.confirmation_id.maxLength, 64);

    for (const args of [
      {},
      { id: "" },
      { id: 123 },
      { id: "m/a" },
      { id: "é" },
      { id: "A".repeat(65) },
      { id, confirm: "true" },
      { id, confirm: null },
      { id, confirmation_id: null },
      { id, confirmation_id: "A".repeat(65) },
      { id, action: "remove" },
    ]) {
      const result = await removeFromLibrary(client, args);
      assert.equal(result.isError, true, JSON.stringify(args));
      assert.match(result.content[0].text, /invalid arguments|validation error/i, JSON.stringify(args));
    }
    for (const workId of ["A", "A_0-".repeat(16)]) {
      await preview(client, workId);
    }
    await verifyFetches(client);
  });

test("remove_from_library previews irreversible effects, rejects mismatches and replay, and retries DELETE",
  { timeout }, async (t) => {
    const client = await connect(t, "remove-from-library-confirmation");
    const { data } = readResult(await removeFromLibrary(client, { id }));
    const { message, confirmation_id, ...previewData } = data;
    assert.deepEqual(previewData, { id, confirmation_required: true });
    assert.match(confirmation_id, /^.{1,64}$/);
    assert.match(message, /m_remove.*irréversible.*statut.*visionnages.*épisodes.*séances.*note.*critique/);
    assert.match(message, /confirmer explicitement/);

    const nextPreview = readResult(await removeFromLibrary(client, { id, confirm: false, confirmation_id })).data;
    assert.equal(nextPreview.confirmation_required, true);
    assert.notEqual(nextPreview.confirmation_id, confirmation_id);
    await assertInvalidConfirmation(client, { id, confirm: true });
    await assertInvalidConfirmation(client, { id, confirm: true, confirmation_id: "unknown" });
    await assertInvalidConfirmation(client, { id: "s_other", confirm: true, confirmation_id });
    await verifyFetches(client);

    const confirmed = { id, confirm: true, confirmation_id };
    const removed = { data: { id, in_library: false } };
    const results = await Promise.all([
      removeFromLibrary(client, confirmed),
      removeFromLibrary(client, confirmed),
    ]);
    const successful = results.filter(({ isError }) => !isError);
    const rejected = results.filter(({ isError }) => isError);
    assert.equal(successful.length, 1);
    assert.equal(rejected.length, 1);
    assert.deepEqual(readResult(successful[0]), removed);
    assert.equal(readResult(rejected[0], true).code, "INVALID_CONFIRMATION");
    await assertInvalidConfirmation(client, confirmed);

    // With a separate confirmation, an already absent work still yields a bodyless 204.
    const alreadyAbsent = await preview(client);
    assert.deepEqual(readResult(await removeFromLibrary(client, alreadyAbsent)), removed);
    await verifyFetches(client);
  });

test("remove_from_library surfaces Refract scope and conflict errors and rejects a 200 response",
  { timeout }, async (t) => {
    const client = await connect(t, "remove-from-library-errors");
    for (const [workId, expected] of [
      ["m_scope", { code: "INSUFFICIENT_SCOPE", request_id: "remove-from-library/403" }],
      ["m_conflict", { code: "CONFLICT", request_id: "remove-from-library/409" }],
      ["m_wrong_status", { code: "INVALID_RESPONSE" }],
    ]) {
      const confirmed = await preview(client, workId);
      assert.deepEqual(readResult(await removeFromLibrary(client, confirmed), true), expected);
      await assertInvalidConfirmation(client, confirmed);
    }
    await verifyFetches(client);
  });

test("remove_from_library expires a confirmation after ten minutes",
  { timeout }, async (t) => {
    const client = await connect(t, "remove-from-library-expiry");
    const expired = await preview(client);
    await verifyFetches(client); // The checkpoint advances the fixture clock by ten minutes.
    await assertInvalidConfirmation(client, expired);
    const fresh = await preview(client);
    assert.deepEqual(readResult(await removeFromLibrary(client, fresh)), { data: { id, in_library: false } });
    await verifyFetches(client);
  });

test("remove_from_library retains at most 256 pending confirmations",
  { timeout }, async (t) => {
    const client = await connect(t, "remove-from-library-limit");
    const oldest = await preview(client);
    const next = await preview(client);
    for (let count = 0; count < 255; count += 1) {
      await preview(client);
    }
    await assertInvalidConfirmation(client, oldest);
    assert.deepEqual(readResult(await removeFromLibrary(client, next)), { data: { id, in_library: false } });
    await verifyFetches(client);
  });
