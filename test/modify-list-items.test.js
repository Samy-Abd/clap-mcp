import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";

const target = { id: "list_weekend", item_id: "m_a" };
const call = (client, args) => client.callTool({ name: "modify_list_items", arguments: args });
function read(result, error = false) {
  assert.equal(Boolean(result.isError), error, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.ok(!JSON.stringify(result).includes(token));
  return result.structuredContent;
}
const checkpoint = async (client) => read(await client.callTool({ name: "get_stats", arguments: {} }));

test("modify_list_items exposes strict schema and validates before API access", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-validation");
  const tool = (await client.listTools()).tools.find(({ name }) => name === "modify_list_items");
  assert.match(tool.description, /lists:write/);
  assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required, ["id", "item_id", "action"]);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["action", "confirm", "confirmation_id", "id", "item_id"]);
  for (const name of ["id", "item_id"]) {
    const prop = tool.inputSchema.properties[name];
    assert.deepEqual([prop.type, prop.minLength, prop.maxLength, prop.pattern], ["string", 1, 64, "^[A-Za-z0-9_-]{1,64}$"]);
  }
  assert.equal(tool.inputSchema.properties.confirm.default, false);
  assert.deepEqual(tool.inputSchema.properties.action.enum, ["add", "remove"]);
  for (const args of [{}, { ...target }, ...["", "../id", "é", "A".repeat(65), 1, null].flatMap((value) => [
    { ...target, id: value, action: "add" }, { ...target, item_id: value, action: "add" },
  ]), { ...target, action: "edit" }, { ...target, action: "add", extra: true },
  { ...target, action: "add", confirm: true }, { ...target, action: "add", confirmation_id: "x" },
  { ...target, action: "remove", confirm: "true" }, { ...target, action: "remove", confirmation_id: "x".repeat(65) }]) {
    const result = await call(client, args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.match(result.content[0].text, /invalid arguments|validation error/i);
  }
  await checkpoint(client);
});

test("modify_list_items accepts PUT 201 and 200 and retries the same bodyless request after 429", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-add");
  for (let i = 0; i < 2; i++) {
    const { data } = read(await call(client, { ...target, action: "add" }));
    assert.deepEqual(data, { type: "movie", is_anime: false, ids: { refract: "m_a", tmdb: 123, imdb: null, tvdb: null }, title: "Un autre jour", original_title: null, year: 2001, position: 9, note: null, added_at: "2026-10-27T20:41:55.120Z" });
  }
  await checkpoint(client);
});

test("modify_list_items previews locally and consumes a confirmation only for the same pair", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-remove");
  const args = { ...target, action: "remove" };
  const { data } = read(await call(client, args));
  assert.equal(data.confirmation_required, true);
  assert.deepEqual([data.id, data.item_id], [target.id, target.item_id]);
  assert.match(data.message, /m_a.*position.*list_weekend/);
  const confirmed = { ...args, confirm: true, confirmation_id: data.confirmation_id };
  for (const invalid of [{ ...args, confirm: true }, { ...confirmed, confirmation_id: "wrong" }, { ...confirmed, id: "other" }, { ...confirmed, item_id: "other" }]) {
    assert.equal(read(await call(client, invalid), true).code, "INVALID_CONFIRMATION");
  }
  await checkpoint(client);
  assert.deepEqual(read(await call(client, confirmed)), { data: { ...target, in_list: false } });
  assert.equal(read(await call(client, confirmed), true).code, "INVALID_CONFIRMATION");
  const next = read(await call(client, args)).data;
  assert.deepEqual(read(await call(client, { ...args, confirm: true, confirmation_id: next.confirmation_id })), { data: { ...target, in_list: false } });
  await checkpoint(client);
});

test("modify_list_items returns safe conflict details and smart-list errors", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "modify-items-errors");
  for (const [item_id, expected] of [
    ["m_conflict", { code: "CONFLICT", request_id: "modify/409", detail: "ITEM_ALREADY_IN_LIST" }],
    ["m_unsafe", { code: "CONFLICT", request_id: "modify/409" }],
    ["m_smart", { code: "SMART_LIST_UNSUPPORTED", request_id: "modify/422" }],
    ["m_invalid", { code: "INVALID_RESPONSE" }],
  ]) assert.deepEqual(read(await call(client, { ...target, item_id, action: "add" }), true), expected);
  await checkpoint(client);
});
