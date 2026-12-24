import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createAuthenticator } from './http-auth.js';
import { t } from './language.js';
import { loadRefractCredentials } from './refract-credentials.js';
import { createServerFactory } from './server.js';
import { createCallTracker, shutdownGraceMs } from './shutdown.js';

const HEADERS_TIMEOUT_MS = 15_000;
// Ne borne que la réception de la requête, pas la durée de la réponse.
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_CONNECTIONS = 256;

// Sans Content-Length : la réponse part en blocs, comme les réponses MCP.
function sendJson(request, response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(request.method === 'HEAD' ? undefined : JSON.stringify(body));
}

function listenError({ code }, host, port) {
  const address = `${isIP(host) === 6 ? `[${host}]` : host}:${port}`;
  if (code === 'EADDRINUSE') return t(`${address} is already in use. Stop the other program or change PORT.`, `${address} est déjà utilisé. Arrêtez l’autre programme ou changez PORT.`);
  if (code === 'EACCES') return t(`The system does not allow listening on ${address}. Change PORT.`, `Le système interdit d’écouter sur ${address}. Changez PORT.`);
  if (code === 'EADDRNOTAVAIL') return t(`${host} is not an address of this computer. Change MCP_HTTP_HOST.`, `${host} n’est pas une adresse de cette machine. Changez MCP_HTTP_HOST.`);
  return t(`MCP HTTP server error (${code ?? 'unknown'}).`, `Erreur du serveur HTTP MCP (${code ?? 'inconnue'}).`);
}

export function startHttpServer(env, authOptions) {
  const { PORT: portEnv, MCP_HTTP_HOST: host = '127.0.0.1' } = env;
  const credentials = loadRefractCredentials(env);
  const authenticator = createAuthenticator(env, credentials, authOptions);
  const port = portEnv === undefined ? 8080 : Number(portEnv);
  if (portEnv !== undefined && (!/^\d+$/.test(portEnv) || port > 65535)) {
    throw new Error(t('PORT must be an integer from 0 to 65535.', 'PORT doit être un entier de 0 à 65535.'));
  }
  if (host !== 'localhost' && !isIP(host)) {
    throw new Error(t('MCP_HTTP_HOST must be an IP address or localhost.', 'MCP_HTTP_HOST doit être une adresse IP ou localhost.'));
  }
  const graceMs = shutdownGraceMs(env);
  const factory = createServerFactory(credentials, env);
  const handler = createMcpHandler(factory);
  const handleMcp = toNodeHandler({
    async fetch(request, context) {
      request.headers.delete('authorization');
      const response = await handler.fetch(request, context);
      response.headers.append('Cache-Control', 'no-store');
      return response;
    },
  });

  const calls = createCallTracker();
  const metadataPaths = new Set(authenticator.oauth ? [
    '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp',
    new URL(authenticator.oauth.metadataUrl).pathname,
  ] : []);
  let stopping;

  // Bound memory independently of peer churn. Never trust forwarding headers.
  const failures = new Map();
  const windowMs = 60_000;
  const maxPeers = 1024;
  const maxFailures = 5;

  function refuse(request, response, peer, { status, challenge }) {
    const now = Date.now();
    let entry = failures.get(peer);
    if (!entry || entry.until <= now) {
      if (!entry && failures.size >= maxPeers) failures.delete(failures.keys().next().value);
      entry = { count: 0, until: now + windowMs };
      failures.set(peer, entry);
    }
    entry.count = Math.min(maxFailures + 1, entry.count + 1);
    if (entry.count === 1 || entry.count === maxFailures || entry.count === maxFailures + 1) {
      const line = JSON.stringify({ event: 'mcp_http_auth_failure', timestamp: new Date().toISOString(), outcome: entry.count > maxFailures ? 'throttled' : 'denied' });
      if (![env.MCP_HTTP_TOKEN, ...credentials.secrets()].some(secret => secret && line.includes(secret))) console.error(line);
    }
    if (entry.count > maxFailures) {
      response.writeHead(429, { 'Retry-After': String(Math.max(1, Math.ceil((entry.until - now) / 1000))) }).end();
    } else response.writeHead(status, challenge ? { 'WWW-Authenticate': challenge } : {}).end();
  }

  async function serveMcp(request, response) {
    const peer = request.socket.remoteAddress ?? 'unknown';
    const result = await authenticator.authenticate(request.headersDistinct.authorization);
    if (response.destroyed) return;
    // Une panne de l'émetteur OAuth n'est pas un échec d'authentification.
    if (result.status === 503) {
      response.writeHead(503).end();
      return;
    }
    if (!result.principal) {
      refuse(request, response, peer, result);
      return;
    }
    request.auth = { token: '', clientId: result.principal.label, scopes: [], extra: { principal: result.principal } };
    await handleMcp(request, response);
  }

  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const path = request.url?.split('?', 1)[0];
    const readOnlyMethod = request.method === 'GET' || request.method === 'HEAD';
    if (path === '/health' || metadataPaths.has(path)) {
      if (!readOnlyMethod) response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      else if (path !== '/health') sendJson(request, response, 200, authenticator.oauth.metadata);
      else if (stopping) sendJson(request, response, 503, { status: 'unavailable' });
      else sendJson(request, response, 200, { status: 'ok' });
      return;
    }
    if (path !== '/mcp') {
      response.writeHead(404).end();
      return;
    }
    if (request.headers.origin !== undefined) {
      response.writeHead(403).end();
      return;
    }
    if (stopping) {
      response.writeHead(503, { Connection: 'close' }).end();
      return;
    }
    response.once('close', calls.start());
    serveMcp(request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    });
  });
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.maxConnections = MAX_CONNECTIONS;

  server.on('error', error => {
    console.error(listenError(error, host, port));
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const address = isIP(host) === 6 ? `[${host}]` : host;
    if (authenticator.usesStaticToken) console.error(factory.profileNotice);
    console.error(`Clap MCP HTTP listening on http://${address}:${server.address().port}/mcp`);
  });

  return Object.freeze({
    server,
    // N'accepte plus de connexion, laisse finir les appels en cours, puis ferme tout.
    stop() {
      stopping ??= (async () => {
        const closed = new Promise(resolve => server.close(() => resolve()));
        await calls.idle(graceMs);
        server.closeAllConnections();
        await handler.close();
        await closed;
        await credentials.close?.();
      })();
      return stopping;
    },
  });
}
