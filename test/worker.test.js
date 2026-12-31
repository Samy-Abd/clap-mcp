import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import worker, { ClapMcp } from '../src/worker.js';
import {
  authorization, confirmRemoval, connectWorker, endpoint, httpToken, previewRemoval, refractResponse, refractToken, removal,
} from './fixtures/worker-client.js';

const origin = new URL(endpoint).origin;

// Imite ce que Cloudflare fournit : un Durable Object nommé et son stockage
// clé-valeur synchrone. restart() perd tout sauf le stockage.
function createWorker({ kv = new Map(), ...vars } = {}) {
  const storage = { kv: { get: key => kv.get(key), put: (key, value) => { kv.set(key, value); } } };
  let instance;
  let forwarded = 0;
  const env = {
    REFRACT_TOKEN: refractToken, MCP_HTTP_TOKEN: httpToken, MCP_AUDIT_LOG: 'false', MCP_TOOL_PROFILE: 'full', ...vars,
    CLAP: { getByName: () => ({ fetch(request) {
      forwarded += 1;
      instance ??= new ClapMcp({ storage }, env);
      return instance.fetch(request);
    } }) },
  };
  return {
    kv,
    fetch: (url, init) => worker.fetch(new Request(url, init), env),
    restart: () => { instance = undefined; },
    get forwarded() { return forwarded; },
  };
}

function mockFetch(t, respond = refractResponse) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    // workerd refuse redirect: "error" avant tout envoi.
    if (!['follow', 'manual', undefined].includes(options?.redirect)) throw new TypeError('Invalid redirect value');
    const call = { method: options?.method ?? 'GET', url: String(input), headers: new Headers(options?.headers) };
    calls.push(call);
    return respond(call.method, call.url);
  });
  return calls;
}

function captureLogs(t) {
  const lines = [];
  t.mock.method(console, 'error', line => lines.push(String(line)));
  return lines;
}

const deletions = calls => calls.filter(call => call.method === 'DELETE').length;

test('le Worker applique les mêmes refus que le serveur HTTP', async t => {
  captureLogs(t);
  const app = createWorker();
  const post = (headers, url = endpoint) => app.fetch(url, { method: 'POST', headers });
  for (const [response, status] of [
    [await post({}), 401],
    [await post({ authorization: `Bearer ${refractToken}` }), 401],
    [await post({ authorization: `${authorization}, ${authorization}` }), 401],
    [await post({ authorization, origin: 'https://example.test' }), 403],
    [await post({}, `${origin}/health`), 405],
    [await post({ authorization }, `${origin}/.well-known/oauth-protected-resource`), 404],
  ]) {
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (status === 401) assert.equal(response.headers.get('www-authenticate'), 'Bearer');
    assert.equal(await response.text(), '');
  }
  const forwarded = app.forwarded;
  assert.equal((await post({ authorization }, `${origin}/other`)).status, 404);
  assert.equal(app.forwarded, forwarded, 'un chemin inconnu ne doit pas réveiller le Durable Object');
});

test('/health répond sans authentification', async () => {
  const app = createWorker();
  const health = await app.fetch(`${origin}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  const head = await app.fetch(`${origin}/health`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('les échecs sont limités par adresse Cloudflare', async t => {
  const logs = captureLogs(t);
  const app = createWorker();
  const attempt = ip => app.fetch(endpoint, { method: 'POST', headers: { 'cf-connecting-ip': ip } });
  for (let i = 0; i < 5; i += 1) assert.equal((await attempt('192.0.2.1')).status, 401);
  const throttled = await attempt('192.0.2.1');
  assert.equal(throttled.status, 429);
  assert.match(throttled.headers.get('retry-after'), /^\d+$/);
  assert.equal((await attempt('192.0.2.2')).status, 401);
  assert.ok(logs.some(line => line.includes('throttled')));
  assert.ok(!logs.join('').includes('192.0.2'));
});

for (const [name, vars, message] of [
  ['jeton Refract absent', { REFRACT_TOKEN: undefined }, /REFRACT_TOKEN/],
  ['jeton MCP trop court', { MCP_HTTP_TOKEN: 'short' }, /MCP_HTTP_TOKEN/],
  ['même jeton des deux côtés', { REFRACT_TOKEN: httpToken }, /MCP_HTTP_TOKEN/],
  ['OAuth Refract, qui exige un disque', { REFRACT_TOKEN: undefined, REFRACT_OAUTH_CLIENT_ID: 'id', REFRACT_OAUTH_REFRESH_TOKEN: 'fake-refresh-token', REFRACT_OAUTH_STATE_DIR: '/tmp/state' }, /REFRACT_OAUTH/],
  ['fichier de clients, qui exige un disque', { MCP_HTTP_CLIENTS_FILE: '/tmp/clients.json' }, /MCP_HTTP_CLIENTS_FILE/],
]) {
  test(`configuration refusée : ${name}`, async t => {
    const logs = captureLogs(t);
    const app = createWorker(vars);
    for (const url of [endpoint, `${origin}/health`]) {
      const response = await app.fetch(url, { headers: { authorization } });
      assert.equal(response.status, 503);
      assert.equal(await response.text(), '');
    }
    assert.equal(logs.length, 1);
    assert.match(logs[0], message);
    assert.ok(!logs[0].includes(httpToken) && !logs[0].includes('fake-refresh-token'));
  });
}

test('le Worker sert les 26 outils et journalise sans secret', async t => {
  const calls = mockFetch(t);
  const logs = captureLogs(t);
  const client = await connectWorker(t, createWorker({ MCP_AUDIT_LOG: 'true' }).fetch);
  assert.equal((await client.listTools()).tools.length, 26);
  const result = await client.callTool({ name: 'get_library', arguments: {} });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.get('authorization'), `Bearer ${refractToken}`);
  assert.equal(logs.length, 1);
  const event = JSON.parse(logs[0]);
  assert.deepEqual([event.tool, event.client], ['get_library', 'default']);
  assert.ok(!logs[0].endsWith('\n') && !logs[0].includes(httpToken));
});

test('sans profil choisi, le Worker reste en lecture seule', async t => {
  const client = await connectWorker(t, createWorker({ MCP_TOOL_PROFILE: undefined }).fetch);
  const names = (await client.listTools()).tools.map(tool => tool.name);
  assert.ok(names.includes('get_library'));
  assert.ok(!names.includes('set_rating') && !names.includes('export_data'));
});

test('une redirection de Refract est refusée sans être suivie', async t => {
  const calls = mockFetch(t, () => new Response(null, { status: 302, headers: { location: 'https://example.test/' } }));
  const client = await connectWorker(t, createWorker().fetch);
  const result = await client.callTool({ name: 'get_library', arguments: {} });
  assert.equal(result.structuredContent.code, 'NETWORK_ERROR');
  assert.equal(calls.length, 1);
});

test('un accord survit au redémarrage du Durable Object et ne sert qu’une fois', async t => {
  const calls = mockFetch(t);
  const app = createWorker();
  const client = await connectWorker(t, app.fetch);
  const state = await previewRemoval(client);
  const stored = JSON.stringify([...app.kv]);
  assert.ok(app.kv.size > 0);
  assert.ok(!stored.includes(refractToken) && !stored.includes(httpToken) && !stored.includes(removal.id));

  app.restart();
  const approved = await confirmRemoval(client, state);
  assert.ok(!approved.isError, approved.content[0]?.text);
  assert.equal(deletions(calls), 1);

  app.restart();
  assert.equal((await confirmRemoval(client, state)).structuredContent.code, 'INVALID_CONFIRMATION');
  assert.equal(deletions(calls), 1);
});

test('changer de jeton invalide les accords conservés', async t => {
  const calls = mockFetch(t);
  const app = createWorker();
  const state = await previewRemoval(await connectWorker(t, app.fetch));
  const rotated = createWorker({ kv: app.kv, REFRACT_TOKEN: 'another-account-token' });
  const result = await confirmRemoval(await connectWorker(t, rotated.fetch), state);
  assert.equal(result.structuredContent.code, 'INVALID_CONFIRMATION');
  assert.equal(deletions(calls), 0);
});

test('un stockage corrompu bloque l’écriture', async t => {
  const calls = mockFetch(t);
  const app = createWorker();
  const client = await connectWorker(t, app.fetch);
  const state = await previewRemoval(client);
  for (const key of app.kv.keys()) app.kv.set(key, '{"not":"a list"}');
  const result = await confirmRemoval(client, state);
  assert.equal(result.structuredContent.code, 'APPROVAL_STORAGE_UNAVAILABLE');
  assert.equal(deletions(calls), 0);
});

test('l’OAuth entrant fonctionne sans jeton statique', async t => {
  const issuer = 'https://issuer.example.test';
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = { ...await exportJWK(publicKey), kid: 'k1', alg: 'ES256' };
  mockFetch(t, (method, url) => {
    if (url.startsWith(`${issuer}/.well-known/`)) return Response.json({ issuer, jwks_uri: `${issuer}/jwks` });
    if (url === `${issuer}/jwks`) return Response.json({ keys: [jwk] });
    return refractResponse(method, url);
  });
  const app = createWorker({
    MCP_HTTP_TOKEN: undefined, MCP_OAUTH_ISSUER: issuer, MCP_OAUTH_RESOURCE: endpoint, MCP_OAUTH_ALLOWED_SUBJECTS: 'alice',
  });
  const metadata = await app.fetch(`${origin}/.well-known/oauth-protected-resource/mcp`);
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).resource, endpoint);
  const token = await new SignJWT({ scope: 'clap:read' }).setProtectedHeader({ alg: 'ES256', kid: 'k1' })
    .setIssuer(issuer).setAudience(endpoint).setSubject('alice').setExpirationTime('5m').sign(privateKey);
  const names = (await (await connectWorker(t, app.fetch, token)).listTools()).tools.map(tool => tool.name);
  assert.ok(names.includes('get_library') && !names.includes('set_rating'));
});

test('le Worker transmet l’activation des jeux au profil HTTP du client', async t => {
  const calls = mockFetch(t, () => Response.json({ data: [], next_cursor: null, has_more: false }));
  const app = createWorker({ MCP_EXPERIMENTAL_GAMES: 'true', MCP_TOOL_PROFILE: 'read-only' });
  const client = await connectWorker(t, app.fetch);
  const { tools } = await client.listTools();
  assert.ok(tools.some(tool => tool.name === 'get_game_library'));
  const result = await client.callTool({ name: 'get_game_library', arguments: {} });
  assert.deepEqual(result.structuredContent, { data: [], next_cursor: null, has_more: false });
  assert.deepEqual(calls.map(call => [call.method, call.url]), [['GET', 'https://getrefract.app/v1/games/library?limit=50']]);
});
