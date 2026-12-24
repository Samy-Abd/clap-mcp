import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createAuditLogger } from '../src/audit-log.js';
import { createOutputPolicy } from '../src/output-policy.js';
import { createRefractClient } from '../src/refract-client.js';
import { loadRefractCredentials } from '../src/refract-credentials.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const initial = 'oauth-initial-refresh-synthetic';
const clientSecret = 'oauth-client-secret-synthetic';

function environment(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'refract-oauth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { REFRACT_OAUTH_CLIENT_ID: 'client-a', REFRACT_OAUTH_REFRESH_TOKEN: initial, REFRACT_OAUTH_STATE_DIR: join(dir, 'state'), ...extra };
}

// Each renewal rotates both tokens, like the real endpoint.
function tokenServer(options = {}) {
  const forms = [];
  const fetchImpl = async (url, request) => {
    assert.equal(url, 'https://getrefract.app/api/auth/oauth2/token');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
    forms.push(Object.fromEntries(new URLSearchParams(request.body)));
    await delay(10);
    const n = forms.length;
    return options.respond?.(n) ?? Response.json({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: options.lifetime ?? 3600 });
  };
  return { forms, fetchImpl };
}

test('static and OAuth modes are exclusive and validated', t => {
  assert.equal(loadRefractCredentials({ REFRACT_TOKEN: 'rfk_synthetic' }).token, 'rfk_synthetic');
  assert.throws(() => loadRefractCredentials({}), /REFRACT_TOKEN must be set/);
  for (const token of ['faux jeton', '"faux"\n', 'fauxjetoné']) {
    assert.throws(() => loadRefractCredentials({ REFRACT_TOKEN: token }), error => /REFRACT_TOKEN holds a space/.test(error.message) && !error.message.includes(token));
  }
  assert.throws(() => loadRefractCredentials({ REFRACT_TOKEN: 'rfk_synthetic', REFRACT_OAUTH_CLIENT_ID: 'a' }),
    error => /Ambiguous/.test(error.message) && !error.message.includes('rfk_synthetic'));
  const env = environment(t);
  for (const [name, value] of [['REFRACT_OAUTH_CLIENT_ID', ''], ['REFRACT_OAUTH_REFRESH_TOKEN', ''],
    ['REFRACT_OAUTH_STATE_DIR', 'relative/dir'], ['REFRACT_OAUTH_STATE_DIR', ''], ['REFRACT_OAUTH_CLIENT_SECRET', 'with space']]) {
    assert.throws(() => loadRefractCredentials({ ...env, [name]: value }), error => error.message.includes(name) && !error.message.includes(initial));
  }
});

test('concurrent calls share one renewal, with the expected form', async t => {
  const server = tokenServer();
  const credentials = loadRefractCredentials(environment(t, { REFRACT_OAUTH_CLIENT_SECRET: clientSecret }), server);
  const tokens = await Promise.all([1, 2, 3, 4].map(() => credentials.accessToken()));
  assert.deepEqual(tokens, Array(4).fill('access-1'));
  assert.equal(await credentials.accessToken(), 'access-1');
  assert.deepEqual(server.forms, [{ grant_type: 'refresh_token', refresh_token: initial, client_id: 'client-a', resource: 'https://getrefract.app/v1', client_secret: clientSecret }]);
  for (const secret of [initial, clientSecret, 'access-1', 'refresh-1']) assert.ok(credentials.secrets().includes(secret));
});

test('a token within 60 seconds of expiry is renewed with the rotated refresh token', async t => {
  const server = tokenServer({ lifetime: 30 });
  const credentials = loadRefractCredentials(environment(t), server);
  assert.equal(await credentials.accessToken(), 'access-1');
  assert.equal(await credentials.accessToken(), 'access-2');
  assert.equal(server.forms[1].refresh_token, 'refresh-1');
});

test('the rotated token is stored encrypted and private, and wins after a restart', async t => {
  const env = environment(t);
  await loadRefractCredentials(env, tokenServer()).accessToken();
  const dir = env.REFRACT_OAUTH_STATE_DIR;
  assert.deepEqual(readdirSync(dir), ['refract-oauth.json']);
  const stored = readFileSync(join(dir, 'refract-oauth.json'), 'utf8');
  for (const secret of [initial, 'refresh-1', 'access-1']) assert.ok(!stored.includes(secret));
  if (process.platform !== 'win32') {
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(join(dir, 'refract-oauth.json')).mode & 0o777, 0o600);
  }
  const server = tokenServer();
  const restarted = loadRefractCredentials(env, server);
  assert.ok(restarted.secrets().includes('refresh-1'));
  assert.equal(restarted.stableSecret, initial);
  await restarted.accessToken();
  assert.equal(server.forms[0].refresh_token, 'refresh-1');
});

test('unreadable state blocks instead of replaying the initial token', async t => {
  const env = environment(t);
  const running = loadRefractCredentials(env, tokenServer({ lifetime: 1 }));
  await running.accessToken();
  const file = join(env.REFRACT_OAUTH_STATE_DIR, 'refract-oauth.json');
  for (const change of [{ REFRACT_OAUTH_REFRESH_TOKEN: 'another-initial-token' }, { REFRACT_OAUTH_CLIENT_ID: 'client-b' }]) {
    assert.throws(() => loadRefractCredentials({ ...env, ...change }), /Unreadable OAuth state/);
  }
  writeFileSync(file, '{"iv":"broken"');
  assert.throws(() => loadRefractCredentials(env), error => /Unreadable OAuth state/.test(error.message) && !error.message.includes(initial));
  await assert.rejects(running.accessToken(), { code: 'REFRACT_CREDENTIALS_STATE' });
});

test('two processes sharing the state never rotate the same token', async t => {
  const env = environment(t);
  const server = tokenServer();
  const first = loadRefractCredentials(env, server);
  const second = loadRefractCredentials(env, server);
  await Promise.all([first.accessToken(), second.accessToken()]);
  assert.deepEqual(server.forms.map(form => form.refresh_token), [initial, 'refresh-1']);
});

test('a stranded lock blocks the renewal without any request', async t => {
  const env = environment(t);
  const server = tokenServer();
  const credentials = loadRefractCredentials(env, { ...server, lockTimeoutMs: 50 });
  mkdirSync(join(env.REFRACT_OAUTH_STATE_DIR, 'refract-oauth.lock'));
  await assert.rejects(credentials.accessToken(), { code: 'REFRACT_CREDENTIALS_STATE' });
  assert.equal(server.forms.length, 0);
});

test('invalid_grant requires a new authorization and is not replayed', async t => {
  const server = tokenServer({ respond: () => Response.json({ error: 'invalid_grant', error_description: initial }, { status: 400 }) });
  const credentials = loadRefractCredentials(environment(t), server);
  for (let i = 0; i < 2; i++) {
    await assert.rejects(credentials.accessToken(), error => error.code === 'REFRACT_REAUTH_REQUIRED' && !error.message.includes(initial));
  }
  assert.equal(server.forms.length, 1);
});

test('network, server and oversized failures keep the state for a later attempt', async t => {
  const env = environment(t);
  const server = tokenServer({ respond: n => {
    if (n === 1) throw new Error(initial);
    if (n === 2) return new Response('unavailable', { status: 503 });
    if (n === 3) return Response.json({ access_token: 'x'.repeat(70_000) });
  } });
  const credentials = loadRefractCredentials(env, server);
  for (let i = 0; i < 3; i++) {
    await assert.rejects(credentials.accessToken(), error => error.code === 'REFRACT_TOKEN_UNAVAILABLE' && !error.message.includes(initial));
  }
  assert.equal(await credentials.accessToken(), 'access-4');
  assert.ok(server.forms.every(form => form.refresh_token === initial));
});

test('a cancelled caller does not abort the rotation in flight', async t => {
  const env = environment(t);
  const server = tokenServer();
  const credentials = loadRefractCredentials(env, server);
  const controller = new AbortController();
  const pending = credentials.accessToken({ signal: controller.signal });
  controller.abort();
  await assert.rejects(pending);
  assert.equal(await credentials.accessToken(), 'access-1');
  assert.equal(server.forms.length, 1);
});

function api(responses) {
  const bearers = [];
  return {
    bearers,
    fetchImpl: async (_url, options) => {
      bearers.push(options.headers.authorization);
      return responses(bearers.length);
    },
  };
}
const invalidToken = () => Response.json({ code: 'INVALID_TOKEN' }, { status: 401 });

test('a 401 INVALID_TOKEN renews once and replays once, writes included', async t => {
  const server = tokenServer();
  const credentials = loadRefractCredentials(environment(t), server);
  const refract = api(n => n === 1 ? invalidToken() : Response.json({ result: 'watched', play: null }, { status: 201 }));
  const client = createRefractClient({ credentials, fetchImpl: refract.fetchImpl });
  await client.logMovieWatch('m_a');
  assert.deepEqual(refract.bearers, ['Bearer access-1', 'Bearer access-2']);

  const refused = api(invalidToken);
  const other = createRefractClient({ credentials, fetchImpl: refused.fetchImpl });
  await assert.rejects(other.logMovieWatch('m_a'), error => error.code === 'INVALID_TOKEN' && !error.uncertain);
  assert.equal(refused.bearers.length, 2);
  assert.equal(server.forms.length, 3);
});

test('a failed renewal after a 401 does not leave the write uncertain', async t => {
  const server = tokenServer({ respond: n => n === 1 ? undefined : Response.json({ error: 'invalid_grant' }, { status: 400 }) });
  const credentials = loadRefractCredentials(environment(t), server);
  const refract = api(invalidToken);
  const client = createRefractClient({ credentials, fetchImpl: refract.fetchImpl });
  await assert.rejects(client.logMovieWatch('m_a'), error => error.code === 'REFRACT_REAUTH_REQUIRED' && !error.uncertain);
  assert.equal(refract.bearers.length, 1);
});

test('a static token is never renewed or replayed', async () => {
  const refract = api(invalidToken);
  const client = createRefractClient({ token: 'rfk_synthetic', fetchImpl: refract.fetchImpl });
  await assert.rejects(client.stats(), { code: 'INVALID_TOKEN' });
  assert.equal(refract.bearers.length, 1);
});

test('output and audit filters follow a dynamic list of secrets', () => {
  const secrets = ['first-secret'];
  const lines = [];
  const outputs = createOutputPolicy(() => secrets);
  const audit = createAuditLogger({ tokens: () => secrets, write: line => lines.push(line) });
  const reflected = { resultType: 'input_required', message: 'renewed-secret' };
  assert.equal(outputs.project('get_stats', reflected), reflected);
  secrets.push('renewed-secret');
  assert.equal(outputs.project('get_stats', reflected).isError, true);
  audit({ tool: 'get_stats', decision: 'allow', outcome: 'failed', durationMs: 1, error: { request_id: 'renewed-secret' } });
  assert.ok(!lines.join('').includes('renewed-secret'));
});

async function connect(t, scenario) {
  const env = environment(t, {
    REFRACT_OAUTH_CLIENT_SECRET: clientSecret, OAUTH_TEST_SCENARIO: scenario, MCP_TOOL_PROFILE: 'full',
  });
  const client = new Client({ name: 'oauth-tests', version: '1' });
  t.after(() => client.close());
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ['--import', './test/fixtures/oauth-fetch.js', 'src/index.js'], cwd: root, env, stderr: 'pipe' });
  let log = '';
  transport.stderr.on('data', chunk => { log += chunk; });
  await client.connect(transport);
  return { client, log: () => log };
}
const anySecret = /oauth-(access|refresh|initial|client-secret)/;

test('stdio: renewed tokens and the client secret never reach results or the audit log', { timeout: 20000 }, async t => {
  const errors = await connect(t, 'reflect');
  for (let days = 1; days <= 3; days++) {
    const result = await errors.client.callTool({ name: 'get_calendar', arguments: { days } });
    assert.equal(result.structuredContent.code, 'SERVER_ERROR', JSON.stringify(result));
    assert.doesNotMatch(JSON.stringify(result), anySecret);
  }
  const lists = await connect(t, 'lists');
  const control = await lists.client.callTool({ name: 'get_lists', arguments: { limit: 5 } });
  assert.equal(control.structuredContent.data?.[0].name, 'Liste', JSON.stringify(control));
  for (let limit = 1; limit <= 4; limit++) {
    const result = await lists.client.callTool({ name: 'get_lists', arguments: { limit } });
    assert.equal(result.structuredContent.code, 'INVALID_RESPONSE', JSON.stringify(result));
    assert.doesNotMatch(JSON.stringify(result), anySecret);
  }
  await delay(50);
  for (const { log } of [errors, lists]) {
    assert.match(log(), /mcp_tool_call/);
    assert.doesNotMatch(log(), anySecret);
  }
});

test('stdio: an expired access token is renewed transparently', { timeout: 20000 }, async t => {
  const { client } = await connect(t, 'expired-once');
  const result = await client.callTool({ name: 'get_stats', arguments: {} });
  assert.notEqual(result.structuredContent.code, 'INVALID_TOKEN');
  assert.doesNotMatch(JSON.stringify(result), anySecret);
});

test('both entry points refuse an ambiguous configuration', async t => {
  const env = { ...process.env, ...environment(t), REFRACT_TOKEN: 'rfk_synthetic', MCP_HTTP_TOKEN: 'h'.repeat(40), PORT: '0' };
  for (const entry of ['src/index.js', 'src/http.js']) {
    await assert.rejects(promisify(execFile)(process.execPath, [entry], { cwd: root, env, timeout: 30000 }),
      error => /Ambiguous/.test(error.stderr) && !error.stderr.includes('rfk_synthetic') && !error.stderr.includes(initial));
  }
});

test('http: MCP_HTTP_TOKEN must differ from every Refract secret', async t => {
  const secret = 'shared-secret-value-0123456789-abcdefgh';
  const env = { ...process.env, ...environment(t, { REFRACT_OAUTH_CLIENT_SECRET: secret }), MCP_HTTP_TOKEN: secret, PORT: '0' };
  delete env.REFRACT_TOKEN;
  await assert.rejects(promisify(execFile)(process.execPath, ['src/http.js'], { cwd: root, env, timeout: 30000 }),
    error => /MCP_HTTP_TOKEN must differ/.test(error.stderr) && !error.stderr.includes(secret));
});

test('shutdown waits for the renewal in flight, even abandoned by its caller, and starts no other', async t => {
  const env = environment(t);
  let answer;
  const credentials = loadRefractCredentials(env, { fetchImpl: () => new Promise(resolve => { answer = resolve; }) });
  const controller = new AbortController();
  const call = credentials.accessToken({ signal: controller.signal });
  controller.abort(new Error('cancelled'));
  await assert.rejects(call, /cancelled/);
  let closed = false;
  const closing = credentials.close().then(() => { closed = true; });
  await delay(20);
  assert.equal(closed, false);
  answer(Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 1 }));
  await closing;
  assert.deepEqual(readdirSync(env.REFRACT_OAUTH_STATE_DIR), ['refract-oauth.json']);
  await assert.rejects(credentials.accessToken(), { code: 'REFRACT_TOKEN_UNAVAILABLE' });
});
