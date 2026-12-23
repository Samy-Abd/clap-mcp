import { randomUUID } from 'node:crypto';

const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_CONFIRMATIONS = 256;

export function createPendingConfirmations() {
  const pending = new Map();
  return {
    issue(target) {
      if (pending.size >= MAX_PENDING_CONFIRMATIONS) {
        pending.delete(pending.keys().next().value);
      }
      const id = randomUUID();
      pending.set(id, { target, expiresAt: Date.now() + CONFIRMATION_TTL_MS });
      return id;
    },
    consume(id, target) {
      const entry = pending.get(id);
      if (!entry || entry.target !== target || entry.expiresAt <= Date.now()) return false;
      pending.delete(id);
      return true;
    },
  };
}
