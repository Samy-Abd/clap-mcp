// L’anglais est la langue par défaut ; le français reste complet avec MCP_LANGUAGE=fr.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'espree';

const root = fileURLToPath(new URL('../', import.meta.url));
const FRENCH = /[àâçèéêëîïôùûœÀÂÇÈÉÊÎÔÙŒ«»]|\b(?:le|la|les|des|une|est|sont|pour|avec|dans|sans|doit|exige|requis)\b/i;
const { MCP_LANGUAGE: _ignored, ...environment } = process.env;

const catalogScript = `
  import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
  import { createServerFactory } from './src/server.js';
  import { errorMessage } from './src/tool-response.js';
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const factory = createServerFactory('refract-fake-test-token', { MCP_TOOL_PROFILE: 'full', MCP_AUDIT_LOG: 'false' });
  await factory({ era: 'legacy' }).connect(serverSide);
  const client = new Client({ name: 'language-tests', version: '1' });
  await client.connect(clientSide);
  const texts = {};
  const visit = (path, value) => {
    for (const [key, child] of Object.entries(value ?? {})) {
      if (key === 'description' && typeof child === 'string') texts[path + '.description'] = child;
      else if (typeof child === 'object') visit(path + '.' + key, child);
    }
  };
  for (const tool of (await client.listTools()).tools) {
    texts[tool.name + '.title'] = tool.title;
    visit(tool.name, tool);
  }
  texts.instructions = client.getInstructions();
  texts.notice = factory.profileNotice;
  texts.error = errorMessage({ code: 'NOT_FOUND' });
  console.log(JSON.stringify(texts));
  await client.close();
`;

function catalog(language) {
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', catalogScript], {
    cwd: root, encoding: 'utf8', timeout: 30_000,
    env: { ...environment, ...(language ? { MCP_LANGUAGE: language } : {}) },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function strings(node, visit, call) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) strings(child, visit, call);
    return;
  }
  if (node.type === 'CallExpression' && node.callee.name === 't') {
    visit.translation(node);
    // Les expressions insérées dans une version ne sont pas des textes à traduire deux fois.
    strings(node.arguments[0], visit, 'english');
    strings(node.arguments[1], visit, 'french');
    return;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') visit.text(node.value, node, call);
  if (node.type === 'TemplateElement') visit.text(node.value.cooked, node, call);
  for (const [key, child] of Object.entries(node)) if (key !== 'loc') strings(child, visit, call);
}

test('le catalogue est en anglais par défaut et entièrement traduit en français', { timeout: 60_000 }, () => {
  const [byDefault, english, french] = [catalog(), catalog('en'), catalog('fr')];
  assert.deepEqual(byDefault, english);
  assert.deepEqual(Object.keys(french), Object.keys(english));
  assert.ok(Object.keys(english).length > 100);
  for (const [path, text] of Object.entries(english)) {
    assert.doesNotMatch(text, FRENCH, path);
    assert.notEqual(french[path], text, path);
  }
});

test('aucun texte français n’existe hors de sa paire anglaise', () => {
  const files = [...readdirSync(`${root}src`).map(name => `src/${name}`), 'bin/clap-mcp.js', 'scripts/live-check.js'];
  let translations = 0;
  for (const file of files) {
    const source = readFileSync(root + file, 'utf8');
    const at = node => `${file}:${node.loc.start.line}`;
    strings(parse(source, { ecmaVersion: 'latest', sourceType: 'module', loc: true, range: true }), {
      translation(node) {
        translations++;
        assert.equal(node.arguments.length, 2, at(node));
        // Les deux versions doivent insérer les mêmes valeurs.
        const values = argument => (argument.expressions ?? []).map(value => source.slice(...value.range))
          .filter(value => !/['"`]/.test(value)).sort();
        assert.deepEqual(values(node.arguments[1]), values(node.arguments[0]), at(node));
      },
      text(text, node, call) {
        if (call !== 'french') assert.doesNotMatch(text, FRENCH, at(node));
      },
    });
  }
  assert.ok(translations > 200, String(translations));
});

test('une langue inconnue arrête le démarrage', () => {
  for (const args of [[], ['http']]) {
    const result = spawnSync(process.execPath, ['bin/clap-mcp.js', ...args], {
      cwd: root, encoding: 'utf8', timeout: 15_000, input: '',
      env: { ...environment, MCP_LANGUAGE: 'de', REFRACT_TOKEN: 'refract-fake-test-token', MCP_HTTP_TOKEN: 'x'.repeat(40), PORT: '0' },
    });
    assert.equal(result.status, 1);
    assert.equal(result.stderr, 'MCP_LANGUAGE must be en or fr.\n');
  }
});

test('la ligne de commande suit la langue choisie', () => {
  const help = language => spawnSync(process.execPath, ['bin/clap-mcp.js', '--help'], {
    cwd: root, encoding: 'utf8', timeout: 15_000, env: { ...environment, MCP_LANGUAGE: language },
  }).stdout;
  assert.match(help('en'), /^Usage: .*\n[\s\S]*Show this help\./);
  assert.match(help('fr'), /^Usage : .*\n[\s\S]*Affiche cette aide\./);
});
