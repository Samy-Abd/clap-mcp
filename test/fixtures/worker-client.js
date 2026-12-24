import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

export const refractToken = 'refract-fake-test-token';
export const httpToken = 'http-fake-test-token-synthetic-secret-0123456789';
export const authorization = `Bearer ${httpToken}`;
export const endpoint = 'https://clap.example.test/mcp';

// Fixe la révision MCP dont les accords passent par requestState sur HTTP.
export async function connectWorker(t, dispatch, token = httpToken) {
  const client = new Client({ name: 'clap-mcp-worker-tests', version: '1.0.0' }, {
    versionNegotiation: { mode: { pin: '2026-07-28' } },
    capabilities: { elicitation: { form: {} } },
    inputRequired: { autoFulfill: false },
  });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), {
    fetch: dispatch,
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  }));
  return client;
}

// Réponses Refract simulées : page vide, titre inconnu, suppression acceptée.
export function refractResponse(method, url) {
  if (method === 'DELETE') return new Response(null, { status: 204 });
  if (new URL(url).pathname === '/v1/library') return Response.json({ data: [], next_cursor: null, has_more: false });
  return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
}

export const removal = { id: 'm_watchlist', action: 'remove' };

export async function previewRemoval(client) {
  const result = await client.callTool({ name: 'set_watchlist', arguments: removal }, { allowInputRequired: true });
  assert.equal(result.resultType, 'input_required', result.content?.[0]?.text);
  assert.match(result.requestState, /^[a-f0-9-]{36}$/);
  return result.requestState;
}

export function confirmRemoval(client, requestState) {
  return client.callTool({
    name: 'set_watchlist',
    arguments: removal,
    requestState,
    inputResponses: { confirm_watchlist_removal: { action: 'accept', content: { confirm: true } } },
  });
}
