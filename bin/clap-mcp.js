#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { t } from '../src/language.js';

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const [command, ...rest] = process.argv.slice(2);

const USAGE = t(`Usage: clap-mcp [http | token | --help | --version]

  (no argument)    Start the MCP server over stdio (REFRACT_TOKEN required).
  http             Start the MCP server over HTTP (REFRACT_TOKEN and client authentication required).
  token            Generate an HTTP client token and its hash for MCP_HTTP_CLIENTS_FILE.
  --help           Show this help.
  --version        Show the version.
`, `Usage : clap-mcp [http | token | --help | --version]

  (sans argument)  Lance le serveur MCP en stdio (REFRACT_TOKEN requis).
  http             Lance le serveur MCP HTTP (REFRACT_TOKEN et une authentification des clients requis).
  token            Génère un jeton client HTTP et son empreinte pour MCP_HTTP_CLIENTS_FILE.
  --help           Affiche cette aide.
  --version        Affiche la version.
`);

if (command === '--help' && rest.length === 0) {
  process.stdout.write(USAGE);
} else if (command === '--version' && rest.length === 0) {
  process.stdout.write(`${packageJson.version}\n`);
} else if (command === 'token' && rest.length === 0) {
  const { createHash, randomBytes } = await import('node:crypto');
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  process.stdout.write(t(
    `Token (shown once, give it to the client): ${token}\ntoken_sha256 (write it in MCP_HTTP_CLIENTS_FILE): ${hash}\n`,
    `Jeton (affiché une seule fois, à remettre au client) : ${token}\ntoken_sha256 (à inscrire dans MCP_HTTP_CLIENTS_FILE) : ${hash}\n`,
  ));
} else if (command === undefined) {
  await import(new URL('../src/index.js', import.meta.url).href);
} else if (command === 'http' && rest.length === 0) {
  await import(new URL('../src/http.js', import.meta.url).href);
} else {
  process.stderr.write(`${t('Unknown argument:', 'Argument inconnu :')} ${[command, ...rest].join(' ')}\n${USAGE}`);
  process.exitCode = 1;
}
