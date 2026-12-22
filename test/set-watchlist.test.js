import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";

const id = "m_watchlist";
const add = { id, action: "add" };
const remove = { id, action: "remove" };
const timeout = 10000;

function setWatchlist(client, args) {
  return client.callTool({ name: "set_watchlist", arguments: args });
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
    assert.deepEqual(Object.keys(properties).sort(), ["action", "confirm", "id"]);
    assert.deepEqual([...required].sort(), ["action", "id"]);
    assert.equal(additionalProperties, false);
    assert.equal(properties.id.type, "string");
    assert.deepEqual([properties.id.minLength, properties.id.maxLength], [1, 64]);
    assert.equal(properties.id.pattern, "^[A-Za-z0-9_-]+$");
    assert.deepEqual([...properties.action.enum].sort(), ["add", "remove"]);
    assert.equal(properties.confirm.type, "boolean");
    assert.equal(properties.confirm.default, false);

    for (const args of [
      { action: "add" },
      { id },
      { ...add, id: "" },
      { ...add, id: 123 },
      { ...add, id: "m/a" },
      { ...add, id: "A".repeat(65) },
      { ...add, action: "delete" },
      { ...add, action: null },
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

test("set_watchlist previews removal without contacting Refract",
  { timeout }, async (t) => {
    const client = await connect(t, "set-watchlist-validation");
    const { data } = readResult(await setWatchlist(client, remove));
    const { message, ...preview } = data;
    assert.deepEqual(preview, { ...remove, confirmation_required: true });
    assert.match(message, /m_watchlist/);
    assert.match(message, /enlève l’entrée de statut planned de la bibliothèque/);
    assert.match(message, /statut est différent de planned.*note, une critique ou un visionnage/);
    assert.match(message, /confirmer explicitement/);
    assert.deepEqual(
      readResult(await setWatchlist(client, { ...remove, confirm: false })).data,
      data,
    );

    // The fixture expects this valid call to be the first fetch in the process.
    const boundaryId = "A";
    const result = readResult(await setWatchlist(client, { ...add, id: boundaryId }));
    assert.equal(result.data.ids.refract, boundaryId);
  });

test("set_watchlist retries after Retry-After, accepts 201 and 200 additions, and removes with bodyless 204",
  { timeout }, async (t) => {
    const client = await connect(t, "set-watchlist");
    const { data: created } = readResult(await setWatchlist(client, add));
    assert.deepEqual([created.type, created.ids.refract, created.status], ["movie", id, "planned"]);
    assert.deepEqual(readResult(await setWatchlist(client, add)).data, created);

    const confirmed = { ...remove, confirm: true };
    const removed = { data: { ...remove, on_watchlist: false } };
    assert.deepEqual(readResult(await setWatchlist(client, confirmed)), removed);
    assert.deepEqual(readResult(await setWatchlist(client, confirmed)), removed);
    // The fixture expects both DELETE requests, including when the entry was already absent.
    assert.deepEqual(readResult(await setWatchlist(client, add)).data, created);
  });

test("set_watchlist preserves Refract conflict details and rejects inconsistent success responses",
  { timeout }, async (t) => {
    const client = await connect(t, "set-watchlist-errors");
    for (const [args, expected] of [
      [{ ...add, id: "m_conflict" }, { code: "IN_LIBRARY", request_id: "set-watchlist/add-409" }],
      [{ ...remove, id: "m_conflict", confirm: true }, { code: "IN_LIBRARY", request_id: "set-watchlist/remove-409" }],
      [{ ...add, id: "m_wrong_id" }, { code: "INVALID_RESPONSE" }],
      [{ ...add, id: "m_wrong_status" }, { code: "INVALID_RESPONSE" }],
      [{ ...remove, id: "m_wrong_delete_status", confirm: true }, { code: "INVALID_RESPONSE" }],
    ]) {
      assert.deepEqual(readResult(await setWatchlist(client, args), true), expected, JSON.stringify(args));
    }
  });
