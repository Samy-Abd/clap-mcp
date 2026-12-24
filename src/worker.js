import { createMcpHandler } from '@modelcontextprotocol/server';
import { createAuthFailures } from './auth-failures.js';
import { createAuthenticator } from './http-auth.js';
import { t } from './language.js';
import { loadRefractCredentials } from './refract-credentials.js';
import { createServerFactory } from './server.js';

const METADATA_PATHS = ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'];
const PATHS = new Set(['/mcp', '/health', ...METADATA_PATHS]);

// Workers have no durable file system: a renewed refresh token would be lost.
const DISK_VARIABLES = ['REFRACT_OAUTH_CLIENT_ID', 'REFRACT_OAUTH_REFRESH_TOKEN', 'REFRACT_OAUTH_CLIENT_SECRET', 'REFRACT_OAUTH_STATE_DIR', 'MCP_HTTP_CLIENTS_FILE'];

function answer(status, headers, body) {
  return new Response(body, { status, headers: { ...headers, 'Cache-Control': 'no-store' } });
}

function answerJson(request, body) {
  return answer(200, { 'Content-Type': 'application/json' }, request.method === 'HEAD' ? null : JSON.stringify(body));
}

// workerd does not implement redirect: "error". Refuse redirects here so the
// Refract credential is never sent to another location.
async function fetchWithoutRedirect(url, options) {
  const response = await fetch(url, { ...options, redirect: 'manual' });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new TypeError('Unexpected redirect.');
  }
  return response;
}

function createRoutes(env, approvalState) {
  const unsupported = DISK_VARIABLES.filter(name => env[name]?.trim());
  if (unsupported.length) {
    throw new Error(t(`${unsupported.join(', ')} cannot be used on Cloudflare Workers, which have no durable disk.`, `${unsupported.join(', ')} n’est pas utilisable sur Cloudflare Workers, qui n’a pas de disque durable.`));
  }
  const credentials = loadRefractCredentials(env);
  const authenticator = createAuthenticator(env, credentials);
  const refuse = createAuthFailures(() => [env.MCP_HTTP_TOKEN, ...credentials.secrets()]);
  const handler = createMcpHandler(createServerFactory(credentials, env, {
    approvalState,
    fetchImpl: fetchWithoutRedirect,
    writeAudit: line => console.error(line.trimEnd()),
  }));

  async function serveMcp(request) {
    if (request.headers.has('origin')) return answer(403);
    const authorization = request.headers.get('authorization');
    const result = await authenticator.authenticate(authorization === null ? [] : [authorization]);
    // An OAuth issuer outage is not an authentication failure.
    if (result.status === 503) return answer(503);
    if (!result.principal) {
      // Cloudflare sets this header itself; clients cannot forge it.
      const { status, headers } = refuse(request.headers.get('cf-connecting-ip') ?? 'unknown', result);
      return answer(status, headers);
    }
    const forwarded = new Request(request);
    forwarded.headers.delete('authorization');
    const response = await handler.fetch(forwarded, {
      authInfo: { token: '', clientId: result.principal.label, scopes: [], extra: { principal: result.principal } },
    });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  return async function route(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/mcp') return serveMcp(request);
    if (pathname !== '/health' && !authenticator.oauth) return answer(404);
    if (request.method !== 'GET' && request.method !== 'HEAD') return answer(405, { Allow: 'GET, HEAD' });
    return answerJson(request, pathname === '/health' ? { status: 'ok' } : authenticator.oauth.metadata);
  };
}

// A single object serves the configured Refract account: approvals, quota,
// budgets and uncertain writes must be seen by every request.
export class ClapMcp {
  constructor(ctx, env) {
    try {
      this.route = createRoutes(env, ctx.storage.kv);
    } catch (error) {
      // Same message as a refused startup on Node; the values are never printed.
      console.error(error.message);
      this.route = async () => answer(503);
    }
  }

  fetch(request) {
    return this.route(request);
  }
}

export default {
  async fetch(request, env) {
    if (!PATHS.has(new URL(request.url).pathname)) return answer(404);
    return env.CLAP.getByName('default').fetch(request);
  },
};
