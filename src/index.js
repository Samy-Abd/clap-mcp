import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServerFactory } from './server.js';

const token = process.env.REFRACT_TOKEN;
if (!token?.trim()) {
  console.error('REFRACT_TOKEN doit être défini dans l’environnement.');
  process.exitCode = 1;
} else {
  await serveStdio(createServerFactory(token));
}
