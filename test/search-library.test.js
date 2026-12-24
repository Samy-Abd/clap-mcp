import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, token } from "./fixtures/stdio-client.js";

test("publishes search_library and matches both title fields across pages and a retry", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "search");
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "search_library");
  assert.ok(tool);
  assert.equal(tool.inputSchema.type, 'object');
  assert.equal(tool.inputSchema.properties.query.type, 'string');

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

test("rejects invalid query input and asks for an identifier when there is no match", { timeout: 30000 }, async (t) => {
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

test("returns the Refract problem code and request ID", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "scope-error");
  const result = await client.callTool({ name: "search_library", arguments: { query: "Été" } });
  assert.equal(result.isError, true);
  const problem = JSON.parse(result.content[0].text);
  assert.equal(problem.code, "INSUFFICIENT_SCOPE");
  assert.equal(problem.request_id, "request/test-403");
  assert.ok(!JSON.stringify(result).includes(token));
});

test("omits Refract error fields that reflect the bearer token", { timeout: 30000 }, async (t) => {
  const client = await connect(t, "reflected-error");
  const result = await client.callTool({ name: "search_library", arguments: { query: "Été" } });
  assert.equal(result.isError, true);
  const problem = JSON.parse(result.content[0].text);
  assert.equal(problem.code, "INVALID_TOKEN");
  assert.equal(problem.request_id, undefined);
  assert.ok(!JSON.stringify(result).includes(token));
});

test('resolves TMDB and IMDb movies and a TheTVDB show through the external search mode', { timeout: 30000 }, async (t) => {
  const client = await connect(t, 'external-search');
  for (const args of [
    { id_type: 'tmdb', id: '123', type: 'movie' },
    { id_type: 'tmdb', id: '789', type: 'show' },
    { id_type: 'imdb', id: 'tt1234567', type: 'movie' },
    { id_type: 'imdb', id: 'tt7654321', type: 'show' },
    { id_type: 'tvdb', id: '456', type: 'show' },
  ]) {
    const result = await client.callTool({ name: 'search_library', arguments: args });
    assert.ok(!result.isError, result.content[0]?.text);
    assert.deepEqual(result.structuredContent.data[0].ids.refract, `r_${args.id_type}`);
  }
});

test('external mode is exclusive, validates provider and media type, and keeps title mode strict', { timeout: 30000 }, async (t) => {
  const client = await connect(t, 'empty');
  for (const args of [
    { id_type: 'tmdb', id: '123', type: 'movie', query: 'Title' },
    { id_type: 'igdb', id: '123', type: 'movie' },
    { id_type: 'tvdb', id: '456', type: 'movie' },
    { id_type: 'tvdb', id: 'abc', type: 'show' },
    { id_type: 'tvdb', id: 456, type: 'show' },
    { id_type: 'tvdb', id: '456', type: 'game' },
    { query: 'Title', extra: true },
  ]) {
    const invalid = await client.callTool({ name: 'search_library', arguments: args });
    assert.equal(invalid.isError, true);
  }
  const titled = await client.callTool({ name: 'search_library', arguments: { query: '  Missing title  ' } });
  assert.ok(!titled.isError, titled.content[0]?.text);
  assert.deepEqual(titled.structuredContent.data, []);
});

test('external no-match and Refract errors are returned through MCP', { timeout: 30000 }, async (t) => {
  const emptyClient = await connect(t, 'external-search-empty');
  const empty = await emptyClient.callTool({ name: 'search_library', arguments: { id_type: 'tvdb', id: '456', type: 'show' } });
  assert.ok(!empty.isError, empty.content[0]?.text);
  assert.deepEqual(empty.structuredContent.data, []);
  assert.match(empty.structuredContent.message, /Aucun titre/);

  const errorClient = await connect(t, 'external-search-error');
  const error = await errorClient.callTool({ name: 'search_library', arguments: { id_type: 'tmdb', id: '123', type: 'movie' } });
  assert.equal(error.isError, true);
  assert.equal(error.structuredContent.code, 'INSUFFICIENT_SCOPE');
  assert.equal(error.structuredContent.request_id, 'external/request-403');

  const mismatchClient = await connect(t, 'external-search-mismatch');
  const mismatch = await mismatchClient.callTool({ name: 'search_library', arguments: { id_type: 'tmdb', id: '123', type: 'movie' } });
  assert.equal(mismatch.isError, true);
  assert.equal(mismatch.structuredContent.code, 'INVALID_RESPONSE');
});
