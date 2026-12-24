import { t } from './language.js';

// Cloud Run coupe l'instance 10 s après SIGTERM : la grâce reste en dessous.
const DEFAULT_GRACE_MS = 8000;
const MAX_GRACE_MS = 9000;

export function shutdownGraceMs(env = process.env) {
  const raw = env.MCP_SHUTDOWN_GRACE_MS;
  if (raw === undefined) return DEFAULT_GRACE_MS;
  if (!/^\d+$/.test(raw) || Number(raw) > MAX_GRACE_MS) {
    throw new Error(t(`MCP_SHUTDOWN_GRACE_MS must be an integer from 0 to ${MAX_GRACE_MS}.`, `MCP_SHUTDOWN_GRACE_MS doit être un entier de 0 à ${MAX_GRACE_MS}.`));
  }
  return Number(raw);
}

export function createCallTracker() {
  let active = 0;
  const waiters = new Set();
  return Object.freeze({
    // Retourne la fonction qui marque la fin de l'appel, sans effet au second passage.
    start() {
      active++;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        if (--active === 0) for (const wake of waiters) wake(true);
      };
    },
    // Résout true dès qu'aucun appel n'est en cours, false à l'expiration du délai.
    idle(graceMs) {
      if (active === 0) return Promise.resolve(true);
      return new Promise(resolve => {
        const wake = value => {
          clearTimeout(timer);
          waiters.delete(wake);
          resolve(value);
        };
        const timer = setTimeout(() => wake(false), graceMs);
        waiters.add(wake);
      });
    },
  });
}

// Premier signal : arrêt propre. Second signal : sortie immédiate.
export function createShutdown({ drain, exit = code => process.exit(code) }) {
  let running;
  return function shutdown() {
    if (running) {
      exit(1);
      return running;
    }
    running = Promise.resolve().then(drain).then(() => exit(0), () => exit(1));
    return running;
  };
}

export function onShutdownSignals(shutdown) {
  process.on('SIGTERM', () => { shutdown(); });
  process.on('SIGINT', () => { shutdown(); });
}
