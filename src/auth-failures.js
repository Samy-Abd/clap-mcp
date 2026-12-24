const WINDOW_MS = 60_000;
const MAX_PEERS = 1024;
const MAX_FAILURES = 5;

// Counts refused authentications per peer and returns the answer to send.
// The caller supplies an address it can trust, never a client-controlled header.
export function createAuthFailures(secrets) {
  // Bound memory independently of peer churn.
  const failures = new Map();
  return function refuse(peer, { status, challenge }) {
    const now = Date.now();
    let entry = failures.get(peer);
    if (!entry || entry.until <= now) {
      if (!entry && failures.size >= MAX_PEERS) failures.delete(failures.keys().next().value);
      entry = { count: 0, until: now + WINDOW_MS };
      failures.set(peer, entry);
    }
    entry.count = Math.min(MAX_FAILURES + 1, entry.count + 1);
    const throttled = entry.count > MAX_FAILURES;
    if (entry.count === 1 || entry.count >= MAX_FAILURES) {
      const line = JSON.stringify({ event: 'mcp_http_auth_failure', timestamp: new Date().toISOString(), outcome: throttled ? 'throttled' : 'denied' });
      if (!secrets().some(secret => secret && line.includes(secret))) console.error(line);
    }
    return throttled
      ? { status: 429, headers: { 'Retry-After': String(Math.max(1, Math.ceil((entry.until - now) / 1000))) } }
      : { status, headers: challenge ? { 'WWW-Authenticate': challenge } : {} };
  };
}
