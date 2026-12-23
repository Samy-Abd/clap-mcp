import { randomUUID } from 'node:crypto';

const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_CONFIRMATIONS = 256;

export function createPendingConfirmations() {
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
