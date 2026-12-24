import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadRefractCredentials } from './refract-credentials.js';
import { createServerFactory } from './server.js';
import { createShutdown, onShutdownSignals, shutdownGraceMs } from './shutdown.js';

try {
  const factory = createServerFactory(loadRefractCredentials(process.env));
  const graceMs = shutdownGraceMs(process.env);
  console.error(factory.profileNotice);
  const handle = serveStdio(factory);
  onShutdownSignals(createShutdown({
    async drain() {
      await factory.drain(graceMs);
      await handle.close();
      // Attend que la dernière réponse ait quitté le processus.
      await new Promise(resolve => process.stdout.write('', () => resolve()));
    },
  }));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
