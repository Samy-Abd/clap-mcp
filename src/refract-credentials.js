import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { t } from './language.js';
import { RefractError } from './refract-client.js';

const TOKEN_URL = 'https://getrefract.app/api/auth/oauth2/token';
const RESOURCE = 'https://getrefract.app/v1';
const VISIBLE_ASCII = /^[\x21-\x7e]{1,8192}$/;
const EXPIRY_MARGIN_MS = 60_000;
const DEFAULT_LIFETIME_SECONDS = 3600;
const REQUEST_TIMEOUT_MS = 30_000;
const LOCK_TIMEOUT_MS = 35_000;
const LOCK_POLL_MS = 100;
const MAX_RESPONSE_BYTES = 64 * 1024;
const KEPT_TOKENS = 32;
const OAUTH_VARIABLES = ['REFRACT_OAUTH_CLIENT_ID', 'REFRACT_OAUTH_REFRESH_TOKEN', 'REFRACT_OAUTH_CLIENT_SECRET', 'REFRACT_OAUTH_STATE_DIR'];

// `stableSecret` seeds the approval storage signature and never changes during
// the life of a configuration.
export function staticCredentials(token) {
  return Object.freeze({ token, stableSecret: token, secrets: () => [token] });
}

// Shared by the stdio and HTTP entry points.
export function loadRefractCredentials(env = process.env, options) {
  const token = env.REFRACT_TOKEN?.trim() ? env.REFRACT_TOKEN : undefined;
  const oauth = OAUTH_VARIABLES.filter(name => env[name]?.trim());
  if (token !== undefined && oauth.length) {
    throw new Error(t(`Ambiguous configuration: REFRACT_TOKEN and ${oauth.join(', ')} are set. Choose a single authentication mode.`, `Configuration ambiguë : REFRACT_TOKEN et ${oauth.join(', ')} sont définis. Choisissez un seul mode d’authentification.`));
  }
  if (token !== undefined) {
    if (!/^[\x21-\x7e]+$/.test(token)) {
      throw new Error(t(
        'REFRACT_TOKEN holds a space, a line break or a non-ASCII character. Copy the token again, without quotes.',
        'REFRACT_TOKEN contient un espace, un retour à la ligne ou un caractère non ASCII. Copiez de nouveau le jeton, sans guillemets.',
      ));
    }
    return staticCredentials(token);
  }
  if (!oauth.length) {
    throw new Error(t('REFRACT_TOKEN must be set in the environment (or the variables REFRACT_OAUTH_CLIENT_ID, REFRACT_OAUTH_REFRESH_TOKEN and REFRACT_OAUTH_STATE_DIR).', 'REFRACT_TOKEN doit être défini dans l’environnement (ou les variables REFRACT_OAUTH_CLIENT_ID, REFRACT_OAUTH_REFRESH_TOKEN et REFRACT_OAUTH_STATE_DIR).'));
  }
  return oauthCredentials(env, options);
}

function failure(code, message) {
  return new RefractError(message, { code });
}

const stateError = message => failure('REFRACT_CREDENTIALS_STATE', message);
const unavailable = () => failure('REFRACT_TOKEN_UNAVAILABLE', 'Renewing the Refract token failed.');
const reauthRequired = () => failure('REFRACT_REAUTH_REQUIRED', 'Refract rejected the refresh token.');

function createStateStore(dir, clientId, initialRefreshToken) {
  const file = join(dir, 'refract-oauth.json');
  const lock = join(dir, 'refract-oauth.lock');
  const key = Buffer.from(hkdfSync('sha256', initialRefreshToken, 'clap-mcp-oauth-state-v1', clientId, 32));
  const aad = Buffer.from(`clap-mcp-oauth-state-v1:${clientId}`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32' && (statSync(dir).mode & 0o077) !== 0) throw new Error();
  } catch {
    throw stateError(t(`REFRACT_OAUTH_STATE_DIR (${dir}) must be a directory that only its owner can access (0700).`, `REFRACT_OAUTH_STATE_DIR (${dir}) doit être un dossier accessible à son seul propriétaire (0700).`));
  }

  return {
    read() {
      try {
        const record = JSON.parse(readFileSync(file, 'utf8'));
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(record.iv, 'base64'), { authTagLength: 16 });
        decipher.setAAD(aad);
        decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
        const plain = Buffer.concat([decipher.update(Buffer.from(record.data, 'base64')), decipher.final()]);
        const { refresh_token: refreshToken } = JSON.parse(plain.toString('utf8'));
        if (!VISIBLE_ASCII.test(refreshToken)) throw new Error();
        return refreshToken;
      } catch (error) {
        if (error.code === 'ENOENT') return;
        throw stateError(t(`Unreadable OAuth state (${file}). It is encrypted with the initial value of REFRACT_OAUTH_REFRESH_TOKEN and bound to REFRACT_OAUTH_CLIENT_ID. Restore those values, or delete this file after a new authorization.`, `État OAuth illisible (${file}). Il est chiffré avec la valeur initiale de REFRACT_OAUTH_REFRESH_TOKEN et lié à REFRACT_OAUTH_CLIENT_ID. Restaurez ces valeurs, ou supprimez ce fichier après une nouvelle autorisation.`));
      }
    },
    write(refreshToken) {
      const temp = join(dir, `refract-oauth.${randomUUID()}.tmp`);
      try {
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        cipher.setAAD(aad);
        const data = Buffer.concat([cipher.update(JSON.stringify({ refresh_token: refreshToken }), 'utf8'), cipher.final()]);
        const handle = openSync(temp, 'wx', 0o600);
        try {
          writeFileSync(handle, JSON.stringify({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') }));
          fsyncSync(handle);
        } finally {
          closeSync(handle);
        }
        renameSync(temp, file);
        // Windows cannot open a directory to flush the rename.
        if (process.platform !== 'win32') {
          const directory = openSync(dir, 'r');
          try { fsyncSync(directory); } finally { closeSync(directory); }
        }
      } catch {
        rmSync(temp, { force: true });
        throw stateError(t(`Cannot save the OAuth state in ${dir}.`, `Impossible d’enregistrer l’état OAuth dans ${dir}.`));
      }
    },
    // Fail closed: a lock stranded by a crash must be removed by the operator.
    async locked(timeoutMs, fn) {
      const deadline = performance.now() + timeoutMs;
      for (;;) {
        try {
          mkdirSync(lock, { mode: 0o700 });
          break;
        } catch (error) {
          // Windows reports EPERM while another process is removing the directory.
          if (!['EEXIST', 'EPERM'].includes(error.code) || performance.now() >= deadline) {
            throw stateError(t(`OAuth lock unavailable (${lock}). Delete this directory if no server still uses it.`, `Verrou OAuth indisponible (${lock}). Supprimez ce dossier s’il ne reste aucun serveur qui l’utilise.`));
          }
          await delay(LOCK_POLL_MS);
        }
      }
      try {
        return await fn();
      } finally {
        rmdirSync(lock);
      }
    },
  };
}

async function readBounded(response) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > MAX_RESPONSE_BYTES) throw new Error();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// The caller may give up waiting, but a rotation in flight is never aborted:
// losing its response would lose the new refresh token.
function abortable(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function oauthCredentials(env, { fetchImpl = (...args) => globalThis.fetch(...args), lockTimeoutMs = LOCK_TIMEOUT_MS } = {}) {
  const {
    REFRACT_OAUTH_CLIENT_ID: clientId, REFRACT_OAUTH_REFRESH_TOKEN: initialRefreshToken,
    REFRACT_OAUTH_STATE_DIR: dir, MCP_HTTP_TOKEN: httpToken,
  } = env;
  const clientSecret = env.REFRACT_OAUTH_CLIENT_SECRET?.trim() ? env.REFRACT_OAUTH_CLIENT_SECRET : undefined;
  if (!VISIBLE_ASCII.test(clientId ?? '')) throw new Error(t('REFRACT_OAUTH_CLIENT_ID is required (visible ASCII characters).', 'REFRACT_OAUTH_CLIENT_ID est requis (caractères ASCII visibles).'));
  if (!VISIBLE_ASCII.test(initialRefreshToken ?? '')) throw new Error(t('REFRACT_OAUTH_REFRESH_TOKEN is required (visible ASCII characters).', 'REFRACT_OAUTH_REFRESH_TOKEN est requis (caractères ASCII visibles).'));
  if (clientSecret !== undefined && !VISIBLE_ASCII.test(clientSecret)) throw new Error(t('REFRACT_OAUTH_CLIENT_SECRET must hold visible ASCII characters.', 'REFRACT_OAUTH_CLIENT_SECRET doit contenir des caractères ASCII visibles.'));
  if (!dir || !isAbsolute(dir)) throw new Error(t('REFRACT_OAUTH_STATE_DIR is required and must be an absolute path.', 'REFRACT_OAUTH_STATE_DIR est requis et doit être un chemin absolu.'));

  const store = createStateStore(dir, clientId, initialRefreshToken);
  let refreshToken = store.read() ?? initialRefreshToken;
  // Every token seen by this process stays filtered, rotated ones included.
  const seen = new Set();
  const remember = value => {
    seen.add(value);
    if (seen.size > KEPT_TOKENS) seen.delete(seen.values().next().value);
  };
  remember(refreshToken);
  let accessToken;
  let expiresAt = 0;
  let monotonicExpiry = 0;
  let refused;
  let unsaved;
  let inflight;
  let closing = false;

  async function requestTokens() {
    const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, resource: RESOURCE });
    // The local contract does not specify client authentication: client_secret_post.
    if (clientSecret !== undefined) form.set('client_secret', clientSecret);
    let response;
    let body;
    try {
      response = await fetchImpl(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: form.toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      body = await readBounded(response);
    } catch {
      throw unavailable();
    }
    if (!response.ok) {
      if (body?.error !== 'invalid_grant') throw unavailable();
      refused = refreshToken;
      throw reauthRequired();
    }
    const lifetime = body?.expires_in ?? DEFAULT_LIFETIME_SECONDS;
    const next = body?.refresh_token ?? refreshToken;
    if (!VISIBLE_ASCII.test(next)) throw unavailable();
    remember(next);
    return { next, access: body?.access_token, lifetime };
  }

  function save(value) {
    unsaved = value;
    store.write(value);
    unsaved = undefined;
  }

  const rotate = () => store.locked(lockTimeoutMs, async () => {
    // Persist a rotation that could not be written before anything else.
    if (unsaved !== undefined) save(unsaved);
    // Another process may have rotated the token since our last read.
    refreshToken = store.read() ?? refreshToken;
    remember(refreshToken);
    if (refreshToken === refused) throw reauthRequired();
    const { next, access, lifetime } = await requestTokens();
    refreshToken = next;
    // Durable before any use of what this response carried.
    save(next);
    if (typeof access !== 'string' || !VISIBLE_ASCII.test(access) || access === httpToken
      || !Number.isFinite(lifetime) || lifetime <= 0) throw unavailable();
    remember(access);
    accessToken = access;
    expiresAt = Date.now() + lifetime * 1000;
    monotonicExpiry = performance.now() + lifetime * 1000;
  });

  // One renewal at a time, shared by concurrent callers.
  function refresh(signal) {
    if (!inflight) {
      if (closing) return Promise.reject(unavailable());
      inflight = rotate().finally(() => { inflight = undefined; });
      inflight.catch(() => {});
    }
    return abortable(inflight, signal);
  }

  const fresh = () => accessToken !== undefined
    && Date.now() < expiresAt - EXPIRY_MARGIN_MS && performance.now() < monotonicExpiry - EXPIRY_MARGIN_MS;

  return Object.freeze({
    stableSecret: initialRefreshToken,
    secrets: () => [...new Set([initialRefreshToken, clientSecret, ...seen].filter(Boolean))],
    async accessToken({ signal } = {}) {
      if (!fresh()) await refresh(signal);
      return accessToken;
    },
    // Shutdown: starts no new renewal and waits for the one in flight, whose
    // response carries the only valid refresh token.
    async close() {
      closing = true;
      await inflight?.catch(() => {});
    },
    // After a 401: renew, unless another caller already replaced that token.
    async renew(refusedToken, { signal } = {}) {
      if (accessToken === refusedToken) accessToken = undefined;
      if (!fresh()) await refresh(signal);
    },
  });
}
