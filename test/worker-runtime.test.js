import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  authorization, confirmRemoval, connectWorker, endpoint, httpToken, previewRemoval, refractResponse, refractToken,
} from './fixtures/worker-client.js';

const [major, minor] = process.versions.node.split('.').map(Number);
const skip = major > 22 || (major === 22 && minor >= 19) ? false : 'Wrangler exige Node.js 22.19 ou plus récent';

// Charge wrangler.jsonc et exécute le Worker dans workerd. Le banc de test fait
// passer ses requêtes sortantes par globalThis.fetch, simulé ici.
test('le Worker configuré fonctionne dans workerd et garde les accords après éviction', { skip, timeout: 60_000 }, async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    calls.push({ method: request.method, url: String(url), authorization: request.headers.get('authorization') });
    return refractResponse(request.method, String(url));
  });
  const { createTestHarness } = await import('wrangler');
  const server = createTestHarness({
    root: fileURLToPath(new URL('../', import.meta.url)),
    workers: [{
      configPath: 'wrangler.jsonc',
      vars: { MCP_TOOL_PROFILE: 'full', MCP_LANGUAGE: 'fr' },
      secrets: { REFRACT_TOKEN: refractToken, MCP_HTTP_TOKEN: httpToken },
    }],
  });
  t.after(() => server.close());
  await server.listen();
  const dispatch = async (url, { method, headers, body } = {}) => {
    const response = await server.fetch(String(url), { method, headers: Object.fromEntries(new Headers(headers)), body });
    return new Response(response.status === 204 ? null : await response.arrayBuffer(), {
      status: response.status, headers: [...response.headers],
    });
  };

  assert.equal((await dispatch(new URL('/health', endpoint))).status, 200);
  assert.equal((await dispatch(endpoint, { method: 'POST' })).status, 401);
  assert.equal((await dispatch(endpoint, { method: 'POST', headers: { authorization, origin: 'https://example.test' } })).status, 403);

  const client = await connectWorker(t, dispatch);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 26);
  assert.match(tools.find(tool => tool.name === 'set_watchlist').description, /liste à voir/);
  const library = await client.callTool({ name: 'get_library', arguments: {} });
  assert.ok(!library.isError, library.content[0]?.text);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/getrefract\.app\/v1\/library\?/);
  assert.equal(calls[0].authorization, `Bearer ${refractToken}`);

  const state = await previewRemoval(client);
  await server.getWorker().evictDurableObject('ClapMcp', { name: 'default' });
  const outcomes = await Promise.all([confirmRemoval(client, state), confirmRemoval(client, state)]);
  assert.equal(outcomes.filter(result => !result.isError).length, 1, JSON.stringify(outcomes));
  assert.equal(outcomes.find(result => result.isError).structuredContent.code, 'INVALID_CONFIRMATION');
  assert.equal(calls.filter(call => call.method === 'DELETE').length, 1);

  const logs = JSON.stringify(server.getLogs());
  assert.match(logs, /mcp_tool_call/);
  assert.ok(!logs.includes(refractToken) && !logs.includes(httpToken));
});
