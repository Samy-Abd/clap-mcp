import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { connect, createServer } from 'node:net';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client, InMemoryTransport, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startHttpServer } from '../src/http-server.js';
import { createServerFactory } from '../src/server.js';
import { createCallTracker, createShutdown, shutdownGraceMs } from '../src/shutdown.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const refractToken = 'refract-fake-test-token';
const httpToken = 'http-fake-test-token-synthetic-secret-0123456789';

// Les appels Refract restent en attente jusqu'à leur libération par le test.
const realFetch = globalThis.fetch;
const pending = [];
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== 'getrefract.app') return realFetch(input, options);
  return new Promise((resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    pending.push(() => resolve(Response.json({ data: [], has_more: false, next_cursor: null })));
  });
};

async function start(t, env = {}) {
  t.mock.method(console, 'error', () => {});
  t.mock.method(process.stderr, 'write', () => true);
  const app = startHttpServer({ REFRACT_TOKEN: refractToken, MCP_HTTP_TOKEN: httpToken, PORT: '0', ...env });
  t.after(() => app.stop());
  await once(app.server, 'listening');
  const client = new Client({ name: 'lifecycle-tests', version: '1' });
  t.after(() => client.close().catch(() => {}));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${httpToken}` } },
  }));
  return { ...app, origin, client };
}

async function upstreamCall(t) {
  while (!pending.length) await delay(5, undefined, { signal: t.signal });
  return pending.shift();
}

test('/health répond sans authentification et sans autre information', async t => {
  const { origin, server } = await start(t);
  const health = await fetch(`${origin}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  const head = await fetch(`${origin}/health`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
    const response = await fetch(`${origin}/health`, { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
  }
  assert.equal((await fetch(`${origin}/.well-known/oauth-protected-resource`)).status, 404);
  assert.equal((await fetch(`${origin}/mcp`, { method: 'POST', headers: { origin: 'https://example.test' } })).status, 403);
  assert.deepEqual([server.headersTimeout, server.requestTimeout, server.maxConnections], [15_000, 30_000, 256]);
});

test('l’arrêt attend l’appel en cours et refuse les nouvelles requêtes', { timeout: 20_000 }, async t => {
  const { origin, client, stop, server } = await start(t);
  // Connexion ouverte avant l'arrêt : les requêtes suivantes y sont encore lues.
  const socket = connect(server.address().port, '127.0.0.1');
  t.after(() => socket.destroy());
  await once(socket, 'connect');
  let received = '';
  socket.on('data', chunk => { received += chunk; });
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_library', arguments: {} } });
  socket.write(`POST /mcp HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${httpToken}\r\nContent-Type: application/json\r\n`
    + `Accept: application/json, text/event-stream\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  const release = await upstreamCall(t);

  let stopped = false;
  const stopping = stop().then(() => { stopped = true; });
  await assert.rejects(fetch(`${origin}/health`, { headers: { connection: 'close' } }));
  const seen = once(server, 'request');
  socket.write('GET /health HTTP/1.1\r\nHost: localhost\r\n\r\n');
  await seen;
  socket.write('POST /mcp HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\n\r\n');
  await once(server, 'request');
  assert.equal(stopped, false);
  release();
  await once(socket, 'close');
  await stopping;
  assert.deepEqual(received.match(/HTTP\/1\.1 \d{3}/g), ['HTTP/1.1 200', 'HTTP/1.1 503', 'HTTP/1.1 503']);
  assert.match(received, /\{"status":"unavailable"\}/);
  await client.close().catch(() => {});
});

test('au-delà de la grâce, l’arrêt ferme les connexions', { timeout: 20_000 }, async t => {
  const { client, stop } = await start(t, { MCP_SHUTDOWN_GRACE_MS: '50' });
  const call = client.callTool({ name: 'get_library', arguments: {} });
  const outcome = assert.rejects(call);
  await upstreamCall(t);
  await stop();
  await outcome;
});

test('arrêt stdio : refuse les nouveaux appels et attend celui en cours', { timeout: 20_000 }, async t => {
  t.mock.method(console, 'error', () => {});
  const factory = createServerFactory(refractToken, { MCP_AUDIT_LOG: 'false' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = factory({ era: 'legacy' });
  await server.connect(serverSide);
  const client = new Client({ name: 'lifecycle-tests', version: '1' });
  t.after(() => client.close());
  await client.connect(clientSide);
  const running = client.callTool({ name: 'get_library', arguments: {} });
  const release = await upstreamCall(t);
  let drained = false;
  const draining = factory.drain(5000).then(value => { drained = value; });
  const refused = await client.callTool({ name: 'get_library', arguments: {} });
  assert.equal(refused.structuredContent.code, 'MCP_SHUTTING_DOWN');
  assert.equal(drained, false);
  release();
  assert.ok(!(await running).isError);
  await draining;
  assert.equal(drained, true);
});

test('le second signal fait sortir immédiatement', async () => {
  const codes = [];
  let finish;
  const shutdown = createShutdown({ drain: () => new Promise(resolve => { finish = resolve; }), exit: code => codes.push(code) });
  const first = shutdown();
  await Promise.resolve();
  shutdown();
  assert.deepEqual(codes, [1]);
  finish();
  await first;
  assert.deepEqual(codes, [1, 0]);
});

test('suivi des appels et bornes de MCP_SHUTDOWN_GRACE_MS', async () => {
  const calls = createCallTracker();
  const done = calls.start();
  assert.equal(await calls.idle(10), false);
  const idle = calls.idle(1000);
  done();
  done();
  assert.equal(await idle, true);
  assert.equal(shutdownGraceMs({}), 8000);
  assert.equal(shutdownGraceMs({ MCP_SHUTDOWN_GRACE_MS: '0' }), 0);
  for (const value of ['9001', '-1', '1.5', '', 'x']) {
    assert.throws(() => shutdownGraceMs({ MCP_SHUTDOWN_GRACE_MS: value }), /MCP_SHUTDOWN_GRACE_MS/);
  }
});

// Sous Windows, kill() termine le processus sans exécuter les gestionnaires de signaux.
for (const signal of ['SIGTERM', 'SIGINT']) {
  for (const entry of ['src/index.js', 'src/http.js']) {
    test(`${entry} : ${signal} arrête proprement`, { skip: process.platform === 'win32', timeout: 30_000 }, async t => {
      const child = spawn(process.execPath, [entry], {
        cwd: root, stdio: ['pipe', 'ignore', 'pipe'],
        env: { ...process.env, REFRACT_TOKEN: refractToken, MCP_HTTP_TOKEN: httpToken, PORT: '0' },
      });
      t.after(() => child.kill('SIGKILL'));
      await once(child.stderr, 'data');
      // Laisse les gestionnaires s'installer après la première ligne.
      await new Promise(resolve => setTimeout(resolve, 200));
      child.kill(signal);
      const [code] = await once(child, 'exit');
      assert.equal(code, 0);
    });
  }
}

test('un port occupé est nommé avec la variable à changer', { timeout: 30_000 }, async t => {
  const occupied = createServer();
  t.after(() => new Promise(resolve => occupied.close(resolve)));
  await new Promise(resolve => occupied.listen(0, '127.0.0.1', resolve));
  const { port } = occupied.address();
  const messages = t.mock.method(console, 'error', () => {});
  const app = startHttpServer({ REFRACT_TOKEN: refractToken, MCP_HTTP_TOKEN: httpToken, PORT: String(port) });
  t.after(() => { process.exitCode = undefined; return app.stop(); });
  await once(app.server, 'error');
  assert.deepEqual(messages.mock.calls.map(call => call.arguments[0]),
    [`127.0.0.1:${port} is already in use. Stop the other program or change PORT.`]);
});
