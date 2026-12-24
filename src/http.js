import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServerFactory } from './server.js';

const TOKEN_PATTERN = '[A-Za-z0-9._~+/-]+=*';
const BEARER_TOKEN = new RegExp(`^${TOKEN_PATTERN}$`);
const BEARER_HEADER = new RegExp(`^Bearer +(${TOKEN_PATTERN})$`, 'i');

function isAuthorized(request, expectedToken) {
  const [authorization, duplicate] = request.headersDistinct.authorization ?? [];
  const token = BEARER_HEADER.exec(authorization ?? '')?.[1];
  if (!token || duplicate !== undefined) return false;

  const suppliedToken = Buffer.from(token);
  return suppliedToken.length === expectedToken.length
    && timingSafeEqual(suppliedToken, expectedToken);
}

function startHttpServer(env) {
  const { REFRACT_TOKEN: refractToken, MCP_HTTP_TOKEN: httpToken, PORT: portEnv, MCP_HTTP_HOST: host = '127.0.0.1' } = env;
  if (!refractToken?.trim()) {
    throw new Error('REFRACT_TOKEN doit être défini dans l’environnement.');
  }
  if (!BEARER_TOKEN.test(httpToken ?? '') || httpToken.length < 32) {
    throw new Error('MCP_HTTP_TOKEN doit être un jeton Bearer valide d’au moins 32 caractères.');
  }
  if (httpToken === refractToken) {
    throw new Error('MCP_HTTP_TOKEN doit être distinct de REFRACT_TOKEN.');
  }
  const port = portEnv === undefined ? 8080 : Number(portEnv);
  if (portEnv !== undefined && (!/^\d+$/.test(portEnv) || port > 65535)) {
    throw new Error('PORT doit être un entier de 0 à 65535.');
  }
  if (host !== 'localhost' && !isIP(host)) {
    throw new Error('MCP_HTTP_HOST doit être une adresse IP ou localhost.');
  }
  const expectedToken = Buffer.from(httpToken);
  const handler = createMcpHandler(createServerFactory(refractToken, env));
  const handleMcp = toNodeHandler({
    async fetch(request, context) {
      request.headers.delete('authorization');
      const response = await handler.fetch(request, context);
      response.headers.append('Cache-Control', 'no-store');
      return response;
    },
  });

  // Bound memory independently of peer churn. Never trust forwarding headers.
  const failures = new Map();
  const windowMs = 60_000;
  const maxPeers = 1024;
  const maxFailures = 5;
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    if (request.url?.split('?', 1)[0] !== '/mcp') {
      response.writeHead(404).end();
      return;
    }
    if (request.headers.origin !== undefined) {
      response.writeHead(403).end();
      return;
    }
    const peer = request.socket.remoteAddress ?? 'unknown';
    const now = Date.now();
    if (!isAuthorized(request, expectedToken)) {
      let entry = failures.get(peer);
      if (!entry || entry.until <= now) {
        if (!entry && failures.size >= maxPeers) failures.delete(failures.keys().next().value);
        entry = { count: 0, until: now + windowMs };
        failures.set(peer, entry);
      }
      entry.count = Math.min(maxFailures + 1, entry.count + 1);
      if (entry.count === 1 || entry.count === maxFailures || entry.count === maxFailures + 1) {
        const line = JSON.stringify({ event: 'mcp_http_auth_failure', timestamp: new Date().toISOString(), outcome: entry.count > maxFailures ? 'throttled' : 'denied' });
        if (![httpToken, refractToken].some(secret => secret && line.includes(secret))) console.error(line);
      }
      if (entry.count > maxFailures) {
        response.writeHead(429, { 'Retry-After': String(Math.max(1, Math.ceil((entry.until - now) / 1000))) }).end();
      } else response.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
      return;
    }
    handleMcp(request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    });
  });

  server.on('error', () => {
    console.error('Erreur du serveur HTTP MCP.');
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const address = isIP(host) === 6 ? `[${host}]` : host;
    console.error(`Refract MCP HTTP listening on http://${address}:${server.address().port}/mcp`);
  });
}

try {
  startHttpServer(process.env);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
