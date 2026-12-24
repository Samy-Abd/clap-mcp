import { performance } from 'node:perf_hooks';
import { RefractError } from './refract-client.js';

// Sliding window of requests actually allowed out, shared by every caller of one
// process. Waiters are served in arrival order.
// Un Retry-After aberrant ne doit pas immobiliser le serveur des jours.
const MAX_BLOCK_SECONDS = 3600;

export function createQuotaLimiter({ limit, windowMs = 60_000 }) {
  const sent = [];
  const queue = [];
  let blockedUntil = 0;

  // Projected send time for the waiter having `ahead` waiters before it.
  function sendTime(ahead, now) {
    const times = sent.slice(-limit);
    let at;
    for (let i = 0; i <= ahead; i++) {
      at = Math.max(now, blockedUntil, times.length >= limit ? times[times.length - limit] + windowMs : 0);
      times.push(at);
    }
    return at;
  }

  function assertFits(waitMs, remainingMs) {
    if (remainingMs && waitMs > remainingMs()) {
      throw new RefractError('Le quota de requêtes Refract impose une attente trop longue.', {
        code: 'MCP_UPSTREAM_QUOTA', retryAfterSeconds: Math.ceil(waitMs / 1000),
      });
    }
  }

  const wakeAll = () => { for (const waiter of queue) waiter.wake?.(); };

  async function wait(signal, remainingMs) {
    const waiter = {};
    queue.push(waiter);
    try {
      for (;;) {
        signal?.throwIfAborted();
        const ahead = queue.indexOf(waiter);
        const now = performance.now();
        const at = sendTime(ahead, now);
        if (ahead === 0 && at <= now) {
          sent.push(now);
          return;
        }
        assertFits(at - now, remainingMs);
        let timer;
        let wake;
        await new Promise(resolve => {
          wake = resolve;
          waiter.wake = resolve;
          signal?.addEventListener('abort', wake, { once: true });
          // Only the head owns a timer; the others are woken when it leaves.
          if (ahead === 0) timer = setTimeout(resolve, Math.ceil(at - now));
        });
        clearTimeout(timer);
        signal?.removeEventListener('abort', wake);
      }
    } finally {
      queue.splice(queue.indexOf(waiter), 1);
      wakeAll();
    }
  }

  return Object.freeze({
    // Returns undefined when the request may leave at once, otherwise a promise
    // resolved when its turn comes. `remainingMs` is the invocation deadline.
    acquire({ signal, remainingMs } = {}) {
      const now = performance.now();
      while (sent.length && sent[0] <= now - windowMs) sent.shift();
      if (!queue.length && sendTime(0, now) <= now) {
        sent.push(now);
        return undefined;
      }
      return wait(signal, remainingMs);
    },
    block(seconds) {
      blockedUntil = Math.max(blockedUntil, performance.now() + Math.min(seconds, MAX_BLOCK_SECONDS) * 1000);
      wakeAll();
    },
  });
}
