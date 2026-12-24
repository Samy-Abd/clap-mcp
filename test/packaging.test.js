import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const binPath = fileURLToPath(new URL('../bin/clap-mcp.js', import.meta.url));
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function runBin(args, env = {}) {
  const childEnv = { ...process.env, ...env };
  delete childEnv.REFRACT_TOKEN;
  delete childEnv.MCP_HTTP_TOKEN;
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete childEnv[key];
  }
  return spawnSync(process.execPath, [binPath, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: childEnv,
    input: '',
    timeout: 15_000,
  });
}

test('--help affiche l’aide sur stdout et quitte avec 0', () => {
  const result = runBin(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /clap-mcp/);
  assert.match(result.stdout, /http/);
  assert.equal(result.stderr, '');
});

test('--version affiche la version du package.json sur stdout', () => {
  const result = runBin(['--version']);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, `${packageJson.version}\n`);
  assert.equal(result.stderr, '');
});

test('un argument inconnu échoue avec code 1 et message sur stderr', () => {
  const result = runBin(['--inconnu']);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.notEqual(result.stderr.trim(), '');
});

test('le mode stdio sans REFRACT_TOKEN échoue avec code non nul', () => {
  const result = runBin([], { REFRACT_TOKEN: undefined, MCP_HTTP_TOKEN: undefined });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
  assert.notEqual(result.stderr.trim(), '');
});

test('le mode http sans jetons échoue avec code non nul', () => {
  const result = runBin(['http'], { REFRACT_TOKEN: undefined, MCP_HTTP_TOKEN: undefined });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
  assert.notEqual(result.stderr.trim(), '');
});

test('npm pack --dry-run ne contient que les fichiers publics attendus', () => {
  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npmCommand, ['pack', '--dry-run', '--json'], {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    timeout: 120_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const [pack] = JSON.parse(result.stdout);
  const paths = pack.files.map((file) => file.path);

  for (const required of ['bin/clap-mcp.js', 'src/index.js', 'src/http.js', 'README.md', 'LICENSE', 'package.json']) {
    assert.ok(paths.includes(required), `${required} doit être inclus`);
  }

  const forbidden = /^(\.|node_modules\/|test\/|scripts\/|tmp\/|\.agents\/|\.approval-state\/|\.github\/)|\.env|refract-openapi\.json$|^coverage\//;
  assert.deepEqual(paths.filter((path) => forbidden.test(path)), []);
  assert.deepEqual(paths.filter((path) => path.endsWith('.md') && path !== 'README.md'), []);
});
