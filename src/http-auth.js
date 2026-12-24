import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { buildOAuthProtectedResourceMetadata, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/server';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import * as z from 'zod/v4';
import { datasets, profiles } from './access-policy.js';
import { t } from './language.js';

const TOKEN_PATTERN = '[A-Za-z0-9._~+/-]+=*';
const BEARER_TOKEN = new RegExp(`^${TOKEN_PATTERN}$`);
const BEARER_HEADER = new RegExp(`^Bearer +(${TOKEN_PATTERN})$`, 'i');

const MAX_CLIENTS_FILE_BYTES = 64 * 1024;
const MAX_CLIENTS = 100;
const MAX_JWT_LENGTH = 8192;
const MAX_ISSUER_DOCUMENT_BYTES = 256 * 1024;
const ISSUER_TIMEOUT_MS = 5000;
const DISCOVERY_RETRY_MS = 10_000;
const CLOCK_TOLERANCE_SECONDS = 5;
const ALGORITHMS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA', 'Ed25519'];
// Du plus large au plus restreint : le premier scope présent l'emporte.
const SCOPE_PROFILES = [['clap:full', 'full'], ['clap:write', 'read-write'], ['clap:read', 'read-only']];
// Erreurs jose imputables au jeton présenté. Toute autre erreur vient de l'émetteur.
const TOKEN_ERRORS = new Set([
  'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWT_EXPIRED', 'ERR_JWT_INVALID', 'ERR_JWS_INVALID',
  'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JOSE_NOT_SUPPORTED',
  'ERR_JWKS_NO_MATCHING_KEY', 'ERR_JWKS_MULTIPLE_MATCHING_KEYS',
]);

const sha256 = value => createHash('sha256').update(value).digest();
const dateTime = z.iso.datetime({ offset: true }).regex(/T\d{2}:\d{2}:\d{2}/);

const clientsSchema = z.strictObject({
  clients: z.array(z.strictObject({
    name: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).refine(name => name !== 'default'),
    token_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    profile: z.enum(profiles),
    export_datasets: z.array(z.enum(datasets)).max(datasets.length).optional(),
    expires_at: dateTime.optional(),
  })).max(MAX_CLIENTS),
}).refine(({ clients }) => new Set(clients.map(client => client.name)).size === clients.length
  && new Set(clients.map(client => client.token_sha256)).size === clients.length);

function logEvent(event) {
  console.error(JSON.stringify({ event, timestamp: new Date().toISOString() }));
}

function createClientsFile(path, env, credentials, staticHash) {
  if (!isAbsolute(path)) throw new Error(t('MCP_HTTP_CLIENTS_FILE must be an absolute path.', 'MCP_HTTP_CLIENTS_FILE doit être un chemin absolu.'));
  let cachedText;
  let cached = [];
  let valid = true;

  function parse(text) {
    const reserved = [...credentials.secrets().filter(Boolean).map(sha256), ...(staticHash ? [staticHash] : [])]
      .map(hash => hash.toString('hex'));
    return clientsSchema.parse(JSON.parse(text)).clients.map(client => {
      if (reserved.includes(client.token_sha256)) throw new Error('reserved');
      // Sans liste propre, seul un client full hérite de la restriction globale des exports.
      const exportDatasets = client.export_datasets?.join(',')
        ?? (client.profile === 'full' ? env.MCP_EXPORT_DATASETS : undefined);
      return {
        hash: Buffer.from(client.token_sha256, 'hex'),
        expiresAt: client.expires_at === undefined ? Infinity : Date.parse(client.expires_at),
        principal: { binding: `client:${client.name}`, label: client.name, profile: client.profile, exportDatasets },
      };
    });
  }

  // Relu à chaque requête pour qu'une révocation prenne effet sans redémarrage.
  function load() {
    try {
      const stats = statSync(path);
      if (!stats.isFile() || stats.size > MAX_CLIENTS_FILE_BYTES) throw new Error('size');
      const text = readFileSync(path, 'utf8');
      if (text !== cachedText) {
        cached = parse(text);
        cachedText = text;
      }
      valid = true;
      return cached;
    } catch {
      if (valid) logEvent('mcp_http_clients_file_invalid');
      valid = false;
      cachedText = undefined;
      cached = [];
      return cached;
    }
  }

  load();
  if (!valid) throw new Error(t('MCP_HTTP_CLIENTS_FILE is missing, unreadable or invalid.', 'MCP_HTTP_CLIENTS_FILE est absent, illisible ou invalide.'));
  return load;
}

function secureUrl(value, name) {
  let url;
  try { url = new URL(value); } catch { throw new Error(t(`${name} must be an https URL.`, `${name} doit être une URL https.`)); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) || url.username || url.password || url.search || url.hash) {
    throw new Error(t(`${name} must be an https URL without credentials, query or fragment (http is accepted for localhost).`, `${name} doit être une URL https sans identifiants, paramètres ni fragment (http accepté pour localhost).`));
  }
  return url;
}

// Lecture bornée en durée et en taille, sans suivre de redirection.
async function boundedFetch(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'manual', signal: options.signal ?? AbortSignal.timeout(ISSUER_TIMEOUT_MS) });
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MAX_ISSUER_DOCUMENT_BYTES) throw new Error('Issuer document too large.');
    chunks.push(chunk);
  }
  return new Response(response.status === 200 ? Buffer.concat(chunks) : null, { status: response.status });
}

function createOAuthVerifier(env, { jwksCooldownMs = 30_000, discoveryRetryMs = DISCOVERY_RETRY_MS } = {}) {
  const { MCP_OAUTH_ISSUER: issuer, MCP_OAUTH_RESOURCE: resource, MCP_OAUTH_ALLOWED_SUBJECTS: allowed } = env;
  if (issuer === undefined && resource === undefined && allowed === undefined) return undefined;
  if (!issuer || !resource || !allowed) {
    throw new Error(t('OAuth requires MCP_OAUTH_ISSUER, MCP_OAUTH_RESOURCE and MCP_OAUTH_ALLOWED_SUBJECTS.', 'OAuth exige MCP_OAUTH_ISSUER, MCP_OAUTH_RESOURCE et MCP_OAUTH_ALLOWED_SUBJECTS.'));
  }
  const issuerUrl = secureUrl(issuer, 'MCP_OAUTH_ISSUER');
  const resourceUrl = secureUrl(resource, 'MCP_OAUTH_RESOURCE');
  if (resourceUrl.href !== resource || !resourceUrl.pathname.endsWith('/mcp')) {
    throw new Error(t('MCP_OAUTH_RESOURCE must be the exact public URL of the endpoint, ending with /mcp.', 'MCP_OAUTH_RESOURCE doit être l’URL publique exacte du point d’entrée, terminée par /mcp.'));
  }
  const subjects = new Set(allowed.split(',').map(value => value.trim()).filter(Boolean));
  if (subjects.size === 0) throw new Error(t('MCP_OAUTH_ALLOWED_SUBJECTS must hold at least one sub identifier.', 'MCP_OAUTH_ALLOWED_SUBJECTS doit contenir au moins un identifiant sub.'));

  const issuerPath = issuerUrl.pathname.replace(/\/$/, '');
  const discoveryUrls = [
    `${issuerUrl.origin}/.well-known/oauth-authorization-server${issuerPath}`,
    `${issuerUrl.origin}${issuerPath}/.well-known/openid-configuration`,
  ];
  async function discover() {
    for (const url of discoveryUrls) {
      const response = await boundedFetch(url);
      if (response.status !== 200) continue;
      const metadata = await response.json();
      if (metadata?.issuer !== issuer || typeof metadata.jwks_uri !== 'string') break;
      return createRemoteJWKSet(secureUrl(metadata.jwks_uri, 'jwks_uri'), {
        timeoutDuration: ISSUER_TIMEOUT_MS, cooldownDuration: jwksCooldownMs, [customFetch]: boundedFetch,
      });
    }
    throw new Error('Issuer discovery failed.');
  }

  let keys;
  let retryAt = 0;
  function loadKeys() {
    if (!keys) {
      if (Date.now() < retryAt) return Promise.reject(new Error('Issuer unavailable.'));
      keys = discover().catch(error => {
        keys = undefined;
        retryAt = Date.now() + discoveryRetryMs;
        throw error;
      });
    }
    return keys;
  }

  return {
    metadata: buildOAuthProtectedResourceMetadata({
      oauthMetadata: { issuer }, resourceServerUrl: resourceUrl, scopesSupported: SCOPE_PROFILES.map(([scope]) => scope).reverse(),
    }),
    metadataUrl: getOAuthProtectedResourceMetadataUrl(resourceUrl),
    async verify(token) {
      if (token.length > MAX_JWT_LENGTH || token.split('.').length !== 3) return { status: 401 };
      let payload;
      try {
        ({ payload } = await jwtVerify(token, async (header, jws) => (await loadKeys())(header, jws), {
          issuer, audience: resource, algorithms: ALGORITHMS,
          requiredClaims: ['exp', 'sub'], clockTolerance: CLOCK_TOLERANCE_SECONDS,
        }));
      } catch (error) {
        return { status: TOKEN_ERRORS.has(error?.code) ? 401 : 503 };
      }
      if (typeof payload.sub !== 'string' || !subjects.has(payload.sub)) return { status: 403 };
      const scopes = new Set([payload.scope, payload.scp].flat()
        .flatMap(value => typeof value === 'string' ? value.split(' ') : []));
      const profile = SCOPE_PROFILES.find(([scope]) => scopes.has(scope))?.[1];
      if (!profile) return { status: 403, insufficientScope: true };
      const fingerprint = sha256(`${issuer}\0${payload.sub}`).toString('hex');
      return {
        principal: {
          binding: `oauth:${fingerprint}`, label: `oauth:${fingerprint.slice(0, 12)}`,
          profile, exportDatasets: profile === 'full' ? env.MCP_EXPORT_DATASETS : undefined,
        },
      };
    },
  };
}

export function createAuthenticator(env, credentials, options) {
  const { MCP_HTTP_TOKEN: httpToken, MCP_HTTP_TOKEN_EXPIRES_AT: tokenExpiry, MCP_HTTP_CLIENTS_FILE: clientsPath } = env;
  let staticEntry;
  if (httpToken !== undefined) {
    if (!BEARER_TOKEN.test(httpToken) || httpToken.length < 32) {
      throw new Error(t('MCP_HTTP_TOKEN must be a valid Bearer token of at least 32 characters.', 'MCP_HTTP_TOKEN doit être un jeton Bearer valide d’au moins 32 caractères.'));
    }
    if (credentials.secrets().includes(httpToken)) {
      throw new Error(t('MCP_HTTP_TOKEN must differ from REFRACT_TOKEN and the Refract OAuth secrets.', 'MCP_HTTP_TOKEN doit être distinct de REFRACT_TOKEN et des secrets Refract OAuth.'));
    }
    if (tokenExpiry !== undefined && !dateTime.safeParse(tokenExpiry).success) {
      throw new Error(t('MCP_HTTP_TOKEN_EXPIRES_AT must be an RFC 3339 date with a time zone.', 'MCP_HTTP_TOKEN_EXPIRES_AT doit être une date RFC 3339 avec fuseau.'));
    }
    staticEntry = {
      hash: sha256(httpToken),
      expiresAt: tokenExpiry === undefined ? Infinity : Date.parse(tokenExpiry),
      principal: { binding: 'static', label: 'default', profile: env.MCP_TOOL_PROFILE, exportDatasets: env.MCP_EXPORT_DATASETS },
    };
  } else if (tokenExpiry !== undefined) {
    throw new Error(t('MCP_HTTP_TOKEN_EXPIRES_AT requires MCP_HTTP_TOKEN.', 'MCP_HTTP_TOKEN_EXPIRES_AT exige MCP_HTTP_TOKEN.'));
  }
  const loadClients = clientsPath === undefined ? undefined : createClientsFile(clientsPath, env, credentials, staticEntry?.hash);
  const oauth = createOAuthVerifier(env, options);
  if (!staticEntry && !loadClients && !oauth) {
    throw new Error(t('Set MCP_HTTP_TOKEN, MCP_HTTP_CLIENTS_FILE or MCP_OAUTH_ISSUER to authenticate clients.', 'Configurez MCP_HTTP_TOKEN, MCP_HTTP_CLIENTS_FILE ou MCP_OAUTH_ISSUER pour authentifier les clients.'));
  }

  function findByToken(token) {
    const supplied = sha256(token);
    const entries = [...(staticEntry ? [staticEntry] : []), ...(loadClients?.() ?? [])];
    let found;
    // Aucune sortie anticipée : chaque empreinte est comparée en temps constant.
    for (const entry of entries) {
      if (timingSafeEqual(supplied, entry.hash)) found = entry;
    }
    return found;
  }

  function refusal(status, { supplied, insufficientScope } = {}) {
    const parameters = [];
    if (insufficientScope) parameters.push('error="insufficient_scope"', 'scope="clap:read"');
    else if (oauth && supplied && status === 401) parameters.push('error="invalid_token"');
    if (oauth) parameters.push(`resource_metadata="${oauth.metadataUrl}"`);
    const challenge = status === 401 || insufficientScope ? ['Bearer', parameters.join(', ')].filter(Boolean).join(' ') : undefined;
    return { status, challenge };
  }

  return Object.freeze({
    usesStaticToken: staticEntry !== undefined,
    oauth: oauth && { metadata: oauth.metadata, metadataUrl: oauth.metadataUrl },
    // Retourne { principal } ou { status, challenge }. `headers` : valeurs Authorization reçues.
    async authenticate(headers = []) {
      const [authorization, duplicate] = headers;
      const token = BEARER_HEADER.exec(authorization ?? '')?.[1];
      if (!token || duplicate !== undefined) return refusal(401, { supplied: headers.length > 0 });
      const entry = findByToken(token);
      if (entry) {
        return entry.expiresAt > Date.now()
          ? { principal: { ...entry.principal, token } }
          : refusal(401, { supplied: true });
      }
      if (!oauth) return refusal(401, { supplied: true });
      const result = await oauth.verify(token);
      return result.principal
        ? { principal: { ...result.principal, token } }
        : refusal(result.status, { supplied: true, insufficientScope: result.insufficientScope });
    },
  });
}
