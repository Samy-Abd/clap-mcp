import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createServerFactory } from '../src/server.js';

const token = 'profile-test-token-synthetic';
const member = {
  id: 'member_id', username: 'example', display_name: 'Example', avatar_url: null, bio: null,
  country: null, locale: 'en', timezone: 'Europe/Paris', profile_url: null, created_at: '2026-10-27T20:41:55.12Z',
};

test('get_profile projects the member and scope names through the read-only MCP profile', async t => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  let requests = 0;
  const factory = createServerFactory(token, { MCP_AUDIT_LOG: 'false' }, {
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://getrefract.app/v1/me');
      assert.equal(init.method, 'GET');
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + token);
      switch (++requests) {
        case 1: return Response.json({ ...member, credential: { scopes: ['profile:read', 'library:read'], extra: 'stripped' } });
        case 2: return Response.json(member);
        case 3: return Response.json({ code: 'INSUFFICIENT_SCOPE', request_id: 'profile_scope' }, { status: 403 });
        default: return Response.json({ ...member, bio: token });
      }
    },
  });
  const server = factory({ era: 'legacy' });
  await server.connect(serverSide);
  const client = new Client({ name: 'profile-tests', version: '1' });
  t.after(() => client.close());
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  assert.equal(tools.find(tool => tool.name === 'get_profile').annotations.readOnlyHint, true);
  const profile = () => client.callTool({ name: 'get_profile', arguments: {} });
  assert.deepEqual((await profile()).structuredContent, { data: { ...member, credential: { scopes: ['profile:read', 'library:read'] } } });
  assert.deepEqual((await profile()).structuredContent, { data: member });
  const forbidden = await profile();
  assert.equal(forbidden.structuredContent.code, 'INSUFFICIENT_SCOPE');
  assert.equal(forbidden.structuredContent.request_id, 'profile_scope');
  const reflected = await profile();
  assert.equal(reflected.structuredContent.code, 'INVALID_RESPONSE');
  assert.doesNotMatch(JSON.stringify(reflected), /profile-test-token-synthetic/);
});
