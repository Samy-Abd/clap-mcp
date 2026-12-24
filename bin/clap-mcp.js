#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const [command, ...rest] = process.argv.slice(2);

const USAGE = `Usage : clap-mcp [http | token | --help | --version]

  (sans argument)  Lance le serveur MCP en stdio (REFRACT_TOKEN requis).
  http             Lance le serveur MCP HTTP (REFRACT_TOKEN et une authentification des clients requis).
  token            Génère un jeton client HTTP et son empreinte pour MCP_HTTP_CLIENTS_FILE.
  --help           Affiche cette aide.
  --version        Affiche la version.
`;

if (command === '--help' && rest.length === 0) {
  process.stdout.write(USAGE);
} else if (command === '--version' && rest.length === 0) {
  process.stdout.write(`${packageJson.version}\n`);
} else if (command === 'token' && rest.length === 0) {
  const { createHash, randomBytes } = await import('node:crypto');
  const token = randomBytes(32).toString('base64url');
  process.stdout.write(`Jeton (affiché une seule fois, à remettre au client) : ${token}\n`
    + `token_sha256 (à inscrire dans MCP_HTTP_CLIENTS_FILE) : ${createHash('sha256').update(token).digest('hex')}\n`);
} else if (command === undefined) {
  await import(new URL('../src/index.js', import.meta.url).href);
} else if (command === 'http' && rest.length === 0) {
  await import(new URL('../src/http.js', import.meta.url).href);
} else {
  process.stderr.write(`Argument inconnu : ${[command, ...rest].join(' ')}\n${USAGE}`);
  process.exitCode = 1;
}
