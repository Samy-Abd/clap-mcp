import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { exportJWK, generateKeyPair, SignJWT, UnsecuredJWT } from 'jose';
import { createAuthenticator } from '../src/http-auth.js';
import { startHttpServer } from '../src/http-server.js';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const refractToken = 'refract-fake-test-token';
const staticToken = 'static-fake-test-token-0123456789abcdef';
const aliceToken = 'alice-fake-test-token-0123456789abcdefg';
const bobToken = 'bob-fake-test-token-0123456789abcdefghi';
const credentials = { secrets: () => [refractToken], stableSecret: refractToken, getToken: async () => refractToken };
const hash = value => createHash('sha256').update(value).digest('hex');
const bearer = token => [`Bearer ${token}`];
const modern = { versionNegotiation: { mode: { pin: '2026-07-28' } }, capabilities: { elicitation: { form: {} } }, inputRequired: { autoFulfill: false } };

// Appels Refract simulés ; les serveurs locaux passent par le fetch réel.
const realFetch = globalThis.fetch;
const upstream = [];
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== 'getrefract.app') return realFetch(input, options);
  upstream.push({ path: url.pathname, authorization: new Headers(options?.headers).get('authorization') });
  return Response.json({ data: [], has_more: false, next_cursor: null });
};

function captureLogs(t) {
  const lines = [];
  t.mock.method(console, 'error', line => lines.push(String(line)));
  t.mock.method(process.stderr, 'write', line => { lines.push(String(line)); return true; });
  return lines;
}

async function clientsFile(t, clients) {
  const dir = await mkdtemp(join(tmpdir(), 'clap-clients-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'clients.json');
  const write = value => writeFile(path, typeof value === 'string' ? value : JSON.stringify({ clients: value }));
  await write(clients);
  return { dir, path, write };
}

async function start(t, env) {
  const app = startHttpServer({ REFRACT_TOKEN: refractToken, PORT: '0', ...env });
  t.after(() => app.stop());
  if (!app.server.listening) await once(app.server, 'listening');
  return { ...app, origin: `http://127.0.0.1:${app.server.address().port}` };
}

async function mcpClient(t, origin, token, options) {
  const client = new Client({ name: 'auth-tests', version: '1' }, options);
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  }));
  return client;
}

const toolNames = async client => (await client.listTools()).tools.map(tool => tool.name);

test('jeton statique : accepté, refusé une fois expiré, date invalide rejetée au démarrage', async () => {
  const env = { MCP_HTTP_TOKEN: staticToken };
  const ok = await createAuthenticator(env, credentials).authenticate(bearer(staticToken));
  assert.equal(ok.principal.label, 'default');
  for (const headers of [undefined, bearer(`${staticToken}x`), [...bearer(staticToken), ...bearer(staticToken)]]) {
    assert.equal((await createAuthenticator(env, credentials).authenticate(headers)).status, 401);
  }
  const expired = createAuthenticator({ ...env, MCP_HTTP_TOKEN_EXPIRES_AT: '2000-01-01T00:00:00Z' }, credentials);
  assert.equal((await expired.authenticate(bearer(staticToken))).status, 401);
  for (const value of ['2030-01-01', '2030-01-01T00:00:00', 'demain']) {
    assert.throws(() => createAuthenticator({ ...env, MCP_HTTP_TOKEN_EXPIRES_AT: value }, credentials), /MCP_HTTP_TOKEN_EXPIRES_AT/);
  }
  assert.throws(() => createAuthenticator({}, credentials), /MCP_HTTP_TOKEN/);
});

test('fichier de clients : profils, expiration, révocation à chaud et échec fermé', async t => {
  const lines = captureLogs(t);
  const alice = { name: 'alice', token_sha256: hash(aliceToken), profile: 'full' };
  const bob = { name: 'bob', token_sha256: hash(bobToken), profile: 'read-only', export_datasets: ['ratings'] };
  const file = await clientsFile(t, [alice, bob]);
  const auth = createAuthenticator({ MCP_HTTP_CLIENTS_FILE: file.path }, credentials);
  const status = async token => (await auth.authenticate(bearer(token))).status ?? 200;

  const accepted = await auth.authenticate(bearer(bobToken));
  assert.deepEqual([accepted.principal.label, accepted.principal.profile, accepted.principal.exportDatasets], ['bob', 'read-only', 'ratings']);
  assert.equal(await status(staticToken), 401);

  await file.write([bob]);
  assert.equal(await status(aliceToken), 401);
  assert.equal(await status(bobToken), 200);

  await file.write([{ ...bob, expires_at: '2000-01-01T00:00:00+01:00' }]);
  assert.equal(await status(bobToken), 401);

  for (const invalid of ['{', JSON.stringify({ clients: [alice, alice] }), JSON.stringify({ clients: [{ ...alice, token: aliceToken }] }),
    JSON.stringify({ clients: [{ ...alice, name: 'default' }] }), JSON.stringify({ clients: [{ ...alice, token_sha256: hash(refractToken) }] }),
    ' '.repeat(70_000)]) {
    await file.write(invalid);
    assert.equal(await status(aliceToken), 401, invalid.slice(0, 40));
  }
  await file.write([alice]);
  assert.equal(await status(aliceToken), 200);
  await rm(file.path);
  assert.equal(await status(aliceToken), 401);

  assert.equal(lines.length, 2); // une ligne par passage de valide à invalide
  for (const line of lines) {
    assert.match(line, /mcp_http_clients_file_invalid/);
    assert.ok(![aliceToken, hash(aliceToken), refractToken, file.dir].some(value => line.includes(value)));
  }
  assert.throws(() => createAuthenticator({ MCP_HTTP_CLIENTS_FILE: file.path }, credentials), /MCP_HTTP_CLIENTS_FILE/);
  assert.throws(() => createAuthenticator({ MCP_HTTP_CLIENTS_FILE: 'clients.json' }, credentials), /chemin absolu/);
});

async function createIssuer(t) {
  const state = { keys: [], hits: [], down: false, discovery: 'openid' };
  const server = createServer((request, response) => {
    state.hits.push(request.url);
    if (state.down) return response.writeHead(500).end();
    const path = state.discovery === 'openid' ? '/tenant/.well-known/openid-configuration' : '/.well-known/oauth-authorization-server/tenant';
    let body;
    if (request.url === path) body = { issuer: state.issuer, jwks_uri: `${state.origin}/jwks` };
    else if (request.url === '/jwks') body = { keys: state.keys };
    else return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  state.origin = `http://127.0.0.1:${server.address().port}`;
  state.issuer = `${state.origin}/tenant`;
  state.addKey = async kid => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    state.keys.push({ ...await exportJWK(publicKey), kid, alg: 'RS256', use: 'sig' });
    return privateKey;
  };
  return state;
}

const resource = 'https://clap.example.test/mcp';
const oauthEnv = issuer => ({ MCP_OAUTH_ISSUER: issuer, MCP_OAUTH_RESOURCE: resource, MCP_OAUTH_ALLOWED_SUBJECTS: 'user-1, user-2' });

function sign(key, issuer, { kid = 'k1', alg = 'RS256', claims = {}, iss = issuer, aud = resource, sub = 'user-1', exp = '5m' } = {}) {
  const jwt = new SignJWT({ scope: 'clap:read', ...claims }).setProtectedHeader({ alg, kid }).setIssuer(iss).setAudience(aud);
  if (sub !== null) jwt.setSubject(sub);
  if (exp !== null) jwt.setExpirationTime(exp);
  return jwt.sign(key);
}

test('configuration OAuth : complète et en https (http réservé à localhost)', () => {
  const env = oauthEnv('https://issuer.example.test');
  createAuthenticator(env, credentials);
  for (const change of [{ MCP_OAUTH_ALLOWED_SUBJECTS: undefined }, { MCP_OAUTH_ALLOWED_SUBJECTS: ' , ' },
    { MCP_OAUTH_ISSUER: 'http://issuer.example.test' }, { MCP_OAUTH_RESOURCE: 'http://clap.example.test/mcp' },
    { MCP_OAUTH_RESOURCE: 'https://clap.example.test' }]) {
    assert.throws(() => createAuthenticator({ ...env, ...change }, credentials), /OAUTH|OAuth/, JSON.stringify(change));
  }
});

test('OAuth : scopes, refus des JWT invalides et rotation des clés', async t => {
  const lines = captureLogs(t);
  const issuer = await createIssuer(t);
  const key = await issuer.addKey('k1');
  const auth = createAuthenticator({ ...oauthEnv(issuer.issuer), MCP_EXPORT_DATASETS: 'ratings' }, credentials, { jwksCooldownMs: 0 });
  const check = async token => auth.authenticate(bearer(token));

  for (const [claims, profile] of [[{ scope: 'clap:read' }, 'read-only'], [{ scope: 'openid clap:write' }, 'read-write'],
    [{ scope: undefined, scp: ['clap:read', 'clap:full'] }, 'full']]) {
    const { principal } = await check(await sign(key, issuer.issuer, { claims }));
    assert.equal(principal.profile, profile);
    assert.equal(principal.exportDatasets, profile === 'full' ? 'ratings' : undefined);
    assert.match(principal.label, /^oauth:[0-9a-f]{12}$/);
  }

  const { privateKey: foreignKey } = await generateKeyPair('RS256');
  const refused = {
    'mauvais émetteur': await sign(key, issuer.issuer, { iss: 'https://other.example.test' }),
    'mauvaise audience': await sign(key, issuer.issuer, { aud: 'https://other.example.test/mcp' }),
    'expiré': await sign(key, issuer.issuer, { exp: Math.floor(Date.now() / 1000) - 60 }),
    'sans exp': await sign(key, issuer.issuer, { exp: null }),
    'sans sub': await sign(key, issuer.issuer, { sub: null }),
    'signature étrangère': await sign(foreignKey, issuer.issuer),
    'kid inconnu': await sign(foreignKey, issuer.issuer, { kid: 'inconnu' }),
    'HS256': await sign(new TextEncoder().encode('s'.repeat(32)), issuer.issuer, { alg: 'HS256' }),
    'none': new UnsecuredJWT({ scope: 'clap:full', sub: 'user-1' }).setIssuer(issuer.issuer).setAudience(resource).setExpirationTime('5m').encode(),
    'pas un JWT': 'not-a-jwt',
  };
  for (const [label, token] of Object.entries(refused)) {
    const result = await check(token);
    assert.equal(result.status, 401, label);
    assert.match(result.challenge, /^Bearer error="invalid_token", resource_metadata="https:\/\/clap\.example\.test\/\.well-known\/oauth-protected-resource\/mcp"$/, label);
  }
  assert.equal((await check(await sign(key, issuer.issuer, { sub: 'intrus' }))).status, 403);
  const unscoped = await check(await sign(key, issuer.issuer, { claims: { scope: 'openid' } }));
  assert.equal(unscoped.status, 403);
  assert.match(unscoped.challenge, /error="insufficient_scope"/);

  const rotated = await issuer.addKey('k2');
  issuer.keys.shift();
  assert.equal((await check(await sign(rotated, issuer.issuer, { kid: 'k2' }))).principal.profile, 'read-only');
  assert.equal((await check(await sign(key, issuer.issuer))).status, 401);
  assert.deepEqual(lines, []);
});

test('OAuth : découverte RFC 8414, et émetteur en panne sans effet sur les autres clients', async t => {
  const issuer = await createIssuer(t);
  const key = await issuer.addKey('k1');
  const token = await sign(key, issuer.issuer);
  const env = { ...oauthEnv(issuer.issuer), MCP_HTTP_TOKEN: staticToken };

  issuer.down = true;
  const auth = createAuthenticator(env, credentials, { discoveryRetryMs: 0 });
  assert.deepEqual(await auth.authenticate(bearer(token)), { status: 503, challenge: undefined });
  assert.equal((await auth.authenticate(bearer(staticToken))).principal.label, 'default');
  issuer.down = false;
  issuer.discovery = 'rfc8414';
  assert.equal((await auth.authenticate(bearer(token))).principal.profile, 'read-only');
});

test('HTTP : outils et audit par client, métadonnées OAuth, aucun jeton ni claim journalisé ou transmis', async t => {
  const lines = captureLogs(t);
  upstream.length = 0;
  const issuer = await createIssuer(t);
  const key = await issuer.addKey('k1');
  const jwt = await sign(key, issuer.issuer, { claims: { scope: 'clap:write', email: 'personne@example.test' } });
  const file = await clientsFile(t, [{ name: 'alice', token_sha256: hash(aliceToken), profile: 'full' }]);
  const { origin } = await start(t, { ...oauthEnv(issuer.issuer), MCP_HTTP_CLIENTS_FILE: file.path, MCP_HTTP_TOKEN: staticToken });

  const [byDefault, alice, oauth] = await Promise.all([staticToken, aliceToken, jwt].map(token => mcpClient(t, origin, token)));
  assert.ok(!(await toolNames(byDefault)).includes('log_watch'));
  assert.ok((await toolNames(alice)).includes('delete_list'));
  const written = await toolNames(oauth);
  assert.ok(written.includes('log_watch') && !written.includes('delete_list'));
  for (const client of [byDefault, alice, oauth]) {
    const result = await client.callTool({ name: 'get_library', arguments: {} });
    assert.ok(!result.isError, result.content[0]?.text);
  }
  const events = lines.filter(line => line.includes('mcp_tool_call')).map(line => JSON.parse(line));
  assert.deepEqual(events.map(event => event.client.replace(/^oauth:.*/, 'oauth')), ['default', 'alice', 'oauth']);
  assert.ok(upstream.length === 3 && upstream.every(call => call.authorization === `Bearer ${refractToken}`));

  for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
    const metadata = await (await fetch(`${origin}${path}`)).json();
    assert.equal(metadata.resource, resource);
    assert.deepEqual(metadata.authorization_servers, [issuer.issuer]);
    assert.equal((await fetch(`${origin}${path}`, { method: 'POST' })).status, 405);
  }
  const anonymous = await fetch(`${origin}/mcp`, { method: 'POST' });
  assert.equal(anonymous.status, 401);
  assert.match(anonymous.headers.get('www-authenticate'), /^Bearer resource_metadata="/);
  const otherAudience = await sign(key, issuer.issuer, { aud: 'https://other.example.test/mcp' });
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    statuses.push((await fetch(`${origin}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${otherAudience}` } })).status);
  }
  assert.deepEqual(statuses.slice(-2), [429, 429]);
  assert.ok(!(await alice.callTool({ name: 'get_library', arguments: {} })).isError);

  const logged = lines.join('\n');
  for (const secret of [staticToken, aliceToken, jwt, otherAudience, refractToken, 'user-1', 'personne@example.test', issuer.issuer]) {
    assert.ok(!logged.includes(secret), 'donnée sensible journalisée');
  }
});

for (const [label, shared] of [['en mémoire', false], ['avec MCP_APPROVAL_STATE_DIR', true]]) {
  test(`une approbation demandée par un client ne sert pas à un autre (${label})`, async t => {
    captureLogs(t);
    const clients = [['alice', aliceToken], ['bob', bobToken]].map(([name, token]) => ({ name, token_sha256: hash(token), profile: 'full' }));
    const file = await clientsFile(t, clients);
    const { origin } = await start(t, { MCP_HTTP_CLIENTS_FILE: file.path, ...(shared ? { MCP_APPROVAL_STATE_DIR: join(file.dir, 'state') } : {}) });
    const alice = await mcpClient(t, origin, aliceToken, modern);
    const bob = await mcpClient(t, origin, bobToken, modern);
    const call = { name: 'create_list', arguments: { name: 'Partagée', visibility: 'public' } };
    const preview = await alice.callTool(call, { allowInputRequired: true });
    assert.equal(preview.resultType, 'input_required');
    const approved = { ...call, requestState: preview.requestState,
      inputResponses: { confirm_list_creation_sharing: { action: 'accept', content: { confirm: true } } } };
    upstream.length = 0;
    const stolen = await bob.callTool(approved);
    assert.equal(stolen.structuredContent.code, 'INVALID_CONFIRMATION');
    assert.equal(upstream.length, 0);
    // L'accord reste utilisable par son auteur : l'appel atteint Refract.
    const own = await alice.callTool(approved);
    assert.notEqual(own.structuredContent?.code, 'INVALID_CONFIRMATION');
    assert.equal(upstream.length, 1);
  });
}

test('clap-mcp token affiche un jeton de 32 octets et son empreinte', async () => {
  const { stdout, stderr } = await execFileAsync(process.execPath, ['bin/clap-mcp.js', 'token'], { cwd: root });
  const token = /: ([A-Za-z0-9_-]{43})\n/.exec(stdout)[1];
  assert.equal(Buffer.from(token, 'base64url').length, 32);
  assert.ok(stdout.includes(hash(token)));
  assert.equal(stdout.split(token).length, 2);
  assert.equal(stderr, '');
});

