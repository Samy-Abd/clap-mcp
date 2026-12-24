import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";
import { exerciseUpdateListApproval, modernApprovalOptions } from './fixtures/update-list-approval.js';
import { failed } from './fixtures/error-body.js';

test('update_list binds modern stdio approvals to exact changes and blocks disclosure', { timeout: 30000 }, async t => {
  const client = await connect(t, 'update-list-modern-stdio', { options: modernApprovalOptions });
  await exerciseUpdateListApproval(client, token);
});

test('update_list refuses restricted writes without a stdio form capability', { timeout: 30000 }, async t => {
  const client = await connect(t, 'update-list-empty');
  for (const fields of [{ visibility: 'public' }, { visibility: 'followers' }, { description: null }]) {
    const response = await client.callTool({ name: 'update_list', arguments: { id: 'list_weekend', ...fields } });
    assert.equal(response.isError, true);
    assert.match(response.content[0].text, /did not declare the required capability/);
  }
  assert.ok(!(await client.callTool({ name: 'update_list', arguments: { id: 'list_weekend' } })).isError);
});
const call = (client, args) => client.callTool({ name: "update_list", arguments: args });
function read(response, error = false) {
  assert.equal(Boolean(response.isError), error, response.content[0]?.text);
  assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
  assert.ok(!JSON.stringify(response).includes(token));
  return response.structuredContent;
}
test("update_list exposes strict schema and validates Unicode and identifiers", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "update-list-unicode");
  const tool = (await client.listTools()).tools.find(({ name }) => name === "update_list");
  assert.match(tool.description, /lists:write/);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required, ["id"]);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["description", "id", "name", "visibility"]);
  for (const args of [{}, ...["", "../id", "é", "a".repeat(65), null, 1].map(id => ({ id })),
    ...[{ name: "" }, { name: null }, { name: "😀".repeat(201) }, { description: "😀".repeat(2001) }, { description: 1 }, { visibility: null }, { visibility: "friends" }, { extra: true }, { idempotency_key: "12345678-1234-4234-8234-123456789abc" }].map(fields => ({ id: "list_weekend", ...fields }))]) {
    const response = await call(client, args);
    assert.equal(response.isError, true, JSON.stringify(args));
    assert.match(response.content[0].text, /invalid arguments|validation error/i);
  }
  const data = read(await call(client, { id: "list_weekend", name: "😀".repeat(200), description: "😀".repeat(2000) })).data;
  assert.equal(data.name, "😀".repeat(200));
  assert.equal(data.description, "😀".repeat(2000));
});
for (const [scenario, args, expected] of [
  ["update-list-empty", {}, { description: "À voir", visibility: "private" }],
  ["update-list-description", { description: "" }, { description: "", visibility: "private" }],
  ["update-list-retry", { description: null, visibility: "followers" }, { description: null, visibility: "followers" }],
]) test(`update_list preserves omissions and accepts ${scenario}`, { timeout: 30000 }, async (t) => {
  const client = await connect(t, scenario, { options: { capabilities: { elicitation: { form: {} } } }, onElicit: () => ({ action: 'accept', content: { confirm: true } }) });
  const { data } = read(await call(client, { id: "list_weekend", ...args }));
  assert.deepEqual(data, { id: "list_weekend", name: "Week-end", ...expected, is_smart: false, item_count: 2, url: null, created_at: "2026-10-27T20:41:55.120Z", updated_at: "2026-10-27T20:41:55.120Z" });
});
for (const [scenario, expected] of [
  ["update-list-error", { code: "CONFLICT", request_id: "update/409", detail: "duplicate_list_name" }],
  ...["invalid", "wrong-id", "wrong-status"].map(suffix => [`update-list-${suffix}`, { code: "INVALID_RESPONSE" }]),
]) test(`update_list handles ${scenario}`, { timeout: 30000 }, async (t) => {
  const client = await connect(t, scenario);
  assert.deepEqual(read(await call(client, { id: "list_weekend", name: "Week-end" }), true), failed(expected));
});
