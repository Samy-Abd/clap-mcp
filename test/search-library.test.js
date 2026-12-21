import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const token = "refract-fake-test-token";
const root = fileURLToPath(new URL("../", import.meta.url));

async function connect(t, scenario) {
  const client = new Client({ name: "refract-mcp-tests", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "./test/fixtures/refract-fetch.js", "src/index.js"],
    cwd: root,
    env: { REFRACT_TOKEN: token, REFRACT_TEST_SCENARIO: scenario },
    stderr: "ignore",
  }));
  return client;
}

test("publishes search_library and matches both title fields across pages and a retry", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "search");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "search_library");
  assert.ok(tool);
  assert.ok(tool.inputSchema.required.includes("query"));
  assert.equal(tool.inputSchema.properties.query.type, "string");

  const result = await client.callTool({ name: tool.name, arguments: { query: "  ETE  " } });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.deepEqual(
    result.structuredContent.data.map(({ ids, type, is_anime, title, original_title }) =>
      [ids.refract, type, is_anime, title, original_title]),
    [
      ["m_a", "movie", false, "L’Été dernier", null],
      ["s_a", "show", true, null, "Un Été Magique"],
    ],
  );
});

test("rejects invalid query input and asks for an identifier when there is no match", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "empty");
  for (const args of [{}, { query: "   " }, { query: 1 }, { query: "Été", unexpected: true }]) {
    const invalid = await client.callTool({ name: "search_library", arguments: args });
    assert.equal(invalid.isError, true);
  }

  const result = await client.callTool({ name: "search_library", arguments: { query: "Missing title" } });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(result.structuredContent.data, []);
  assert.match(result.structuredContent.message, /\b(?:ID|identifier|identifiant)\b/i);
});

test("returns the Refract problem code and request ID", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "scope-error");
  const result = await client.callTool({ name: "search_library", arguments: { query: "Été" } });
  assert.equal(result.isError, true);
  const problem = JSON.parse(result.content[0].text);
  assert.equal(problem.code, "INSUFFICIENT_SCOPE");
  assert.equal(problem.request_id, "request/test-403");
  assert.ok(!JSON.stringify(result).includes(token));
});

test("omits Refract error fields that reflect the bearer token", { timeout: 10000 }, async (t) => {
  const client = await connect(t, "reflected-error");
  const result = await client.callTool({ name: "search_library", arguments: { query: "Été" } });
  assert.equal(result.isError, true);
  const problem = JSON.parse(result.content[0].text);
  assert.equal(problem.code, "INVALID_TOKEN");
  assert.equal(problem.request_id, undefined);
  assert.ok(!JSON.stringify(result).includes(token));
});
