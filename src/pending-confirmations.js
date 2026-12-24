import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { t } from './language.js';
import { RefractError } from './refract-client.js';

const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_CONFIRMATIONS = 256;

function stored(action) {
  try {
    return action();
  } catch {
    throw new RefractError('Approval storage unavailable.', { code: 'APPROVAL_STORAGE_UNAVAILABLE' });
  }
}

export function createPendingConfirmations(storage) {
  if (storage) return createStoredConfirmations(storage);
  const pending = new Map();
  return {
    issue(target, snapshot) {
      if (pending.size >= MAX_PENDING_CONFIRMATIONS) {
        pending.delete(pending.keys().next().value);
      }
      const id = randomUUID();
      pending.set(id, { target, snapshot, expiresAt: Date.now() + CONFIRMATION_TTL_MS });
      return id;
    },
    consume(id, target) {
      const entry = pending.get(id);
      if (!entry || entry.target !== target || entry.expiresAt <= Date.now()) return;
      pending.delete(id);
      return entry;
    },
  };
}

function createSigner(secret, key) {
  const mac = value => createHmac('sha256', secret).update(value).digest('hex');
  return { mac, namespace: mac(`refract-mcp-approvals-v1:${key}`) };
}

function createTransaction(storage, initial, validate) {
  return storage.state
    ? createStateTransaction(storage, initial, validate)
    : createFileTransaction(storage, initial, validate);
}

// For a synchronous store owned by a single thread, such as the storage of a
// Durable Object. No lock is needed: fn never yields.
function createStateTransaction({ state: store, secret, key }, initial, validate) {
  const { mac, namespace } = createSigner(secret, key);
  function transact(fn) {
    let state = initial();
    const before = stored(() => {
      const value = store.get(namespace);
      if (value === undefined) return value;
      state = JSON.parse(value);
      if (!validate(state)) throw new Error();
      return value;
    });
    const result = fn(state);
    const payload = JSON.stringify(state);
    if (payload !== before) stored(() => store.put(namespace, payload));
    return result;
  }
  return { transact, mac };
}

// The lock is deliberately fail-closed, including after a crash. An administrator
// can remove a stranded lock after ensuring no server still uses the directory.
function createFileTransaction({ dir, secret, key }, initial, validate) {
  if (!isAbsolute(dir) || !secret) throw new Error(t('MCP_APPROVAL_STATE_DIR must be a private absolute path.', 'MCP_APPROVAL_STATE_DIR doit être un chemin absolu privé.'));
  const { mac, namespace } = createSigner(secret, key);
  const file = join(dir, `${namespace}.json`);
  const lock = join(dir, `${namespace}.lock`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    throw new Error(t(`MCP_APPROVAL_STATE_DIR (${dir}) cannot be created.`, `MCP_APPROVAL_STATE_DIR (${dir}) ne peut pas être créé.`));
  }
  function transact(fn) {
    stored(() => mkdirSync(lock, { mode: 0o700 }));
    let temp;
    try {
      // Only this namespace's lock holder may create these temporary files.
      stored(() => {
        for (const name of readdirSync(dir)) {
          if (new RegExp(`^${namespace}\\.[0-9a-f-]{36}\\.tmp$`).test(name)) rmSync(join(dir, name), { force: true });
        }
      });
      let state = initial();
      let exists = false;
      try {
        const record = JSON.parse(readFileSync(file, 'utf8'));
        const expected = Buffer.from(mac(record.payload), 'hex');
        const actual = Buffer.from(record.mac, 'hex');
        if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error();
        state = JSON.parse(record.payload);
        if (!validate(state)) throw new Error();
        exists = true;
      } catch (error) {
        if (error.code !== 'ENOENT') stored(() => { throw error; });
      }
      const before = JSON.stringify(state);
      const result = fn(state);
      const payload = JSON.stringify(state);
      if (exists && payload === before) return result;
      temp = join(dir, `${namespace}.${randomUUID()}.tmp`);
      stored(() => {
        writeFileSync(temp, JSON.stringify({ payload, mac: mac(payload) }), { flag: 'wx', mode: 0o600, flush: true });
        renameSync(temp, file);
      });
      return result;
    } finally {
      if (temp) rmSync(temp, { force: true });
      rmdirSync(lock);
    }
  }
  return { transact, mac };
}

function createStoredConfirmations(storage) {
  const { transact, mac } = createTransaction(storage, () => [], entries => Array.isArray(entries) && entries.length <= MAX_PENDING_CONFIRMATIONS);
  const active = entries => {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (!entries[i] || !Number.isSafeInteger(entries[i].expiresAt) || entries[i].expiresAt <= Date.now()) entries.splice(i, 1);
    }
  };
  return {
    issue(target, snapshot) {
      return transact(entries => {
        active(entries);
        if (entries.length >= MAX_PENDING_CONFIRMATIONS) entries.shift();
        const id = randomUUID();
        entries.push({ id, target: mac(target), snapshot, expiresAt: Date.now() + CONFIRMATION_TTL_MS });
        return id;
      });
    },
    consume(id, target) {
      if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) return;
      return transact(entries => {
        active(entries);
        const index = entries.findIndex(entry => entry.id === id && entry.target === mac(target));
        if (index < 0) return;
        return entries.splice(index, 1)[0];
      });
    },
  };
}

// A separate signed namespace retains conflict guards without storing list IDs.
export function createReorderConflictStore(storage) {
  const initial = () => ({ epoch: randomUUID(), generation: 0, saturated: false, conflicts: {} });
  const valid = state => state && typeof state === 'object' && !Array.isArray(state)
    && typeof state.epoch === 'string' && /^[0-9a-f-]{36}$/.test(state.epoch)
    && Number.isSafeInteger(state.generation) && state.generation >= 0
    && typeof state.saturated === 'boolean' && state.conflicts && typeof state.conflicts === 'object'
    && !Array.isArray(state.conflicts) && Object.entries(state.conflicts).length <= 256
    && Object.entries(state.conflicts).every(([key, value]) => /^[0-9a-f]{64}$/.test(key)
      && value && Number.isSafeInteger(value.generation) && value.generation >= 0 && typeof value.stale === 'boolean');
  if (!storage) {
    const state = initial();
    return { transact: fn => fn(state), identify: id => id };
  }
  const { transact, mac } = createTransaction({ ...storage, key: 'reorder_list_conflicts' }, initial, valid);
  return { transact, identify: id => mac(`reorder-list:${id}`) };
}
