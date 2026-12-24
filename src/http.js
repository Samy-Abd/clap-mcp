import { startHttpServer } from './http-server.js';
import { createShutdown, onShutdownSignals } from './shutdown.js';

try {
  const { stop } = startHttpServer(process.env);
  onShutdownSignals(createShutdown({ drain: stop }));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
