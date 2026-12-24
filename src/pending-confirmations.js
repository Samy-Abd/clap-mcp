import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_CONFIRMATIONS = 256;

export function createPendingConfirmations(storage) {
  if (storage) return createFileConfirmations(storage);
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

// The lock is deliberately fail-closed, including after a crash. An administrator
// can remove a stranded lock after ensuring no server still uses the directory.
function createFileConfirmations({ dir, secret, key }) {
  if (!isAbsolute(dir) || !secret) throw new Error('MCP_APPROVAL_STATE_DIR doit être un chemin absolu privé.');
  const mac = value => createHmac('sha256', secret).update(value).digest('hex');
  const namespace = mac(`refract-mcp-approvals-v1:${key}`);
  const file = join(dir, `${namespace}.json`);
  const lock = join(dir, `${namespace}.lock`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  function transact(fn) {
    try { mkdirSync(lock, { mode: 0o700 }); } catch { throw new Error('Stockage des approbations indisponible.'); }
    let temp;
    try {
      // Only this namespace's lock holder may create these temporary files.
      for (const name of readdirSync(dir)) {
        if (new RegExp(`^${namespace}\\.[0-9a-f-]{36}\\.tmp$`).test(name)) rmSync(join(dir, name), { force: true });
      }
      let entries = [];
      try {
        const record = JSON.parse(readFileSync(file, 'utf8'));
        const expected = Buffer.from(mac(record.payload), 'hex');
        const actual = Buffer.from(record.mac, 'hex');
        if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error();
        entries = JSON.parse(record.payload);
        if (!Array.isArray(entries) || entries.length > MAX_PENDING_CONFIRMATIONS) throw new Error();
      } catch (error) {
        if (error.code !== 'ENOENT') throw new Error('Stockage des approbations invalide.');
      }
      entries = entries.filter(entry => entry && Number.isSafeInteger(entry.expiresAt) && entry.expiresAt > Date.now());
      const result = fn(entries);
      const payload = JSON.stringify(entries);
      temp = join(dir, `${namespace}.${randomUUID()}.tmp`);
      writeFileSync(temp, JSON.stringify({ payload, mac: mac(payload) }), { flag: 'wx', mode: 0o600, flush: true });
      renameSync(temp, file);
      return result;
    } finally {
      if (temp) rmSync(temp, { force: true });
      rmdirSync(lock);
    }
  }
  return {
    issue(target, snapshot) {
      return transact(entries => {
        if (entries.length >= MAX_PENDING_CONFIRMATIONS) entries.shift();
        const id = randomUUID();
        entries.push({ id, target: mac(target), snapshot, expiresAt: Date.now() + CONFIRMATION_TTL_MS });
        return id;
      });
    },
    consume(id, target) {
      if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) return;
      return transact(entries => {
        const index = entries.findIndex(entry => entry.id === id && entry.target === mac(target));
        if (index < 0) return;
        return entries.splice(index, 1)[0];
      });
    },
  };
}
