// Garde la documentation alignée sur le code et les deux langues équivalentes.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createServerFactory } from '../src/server.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');
const pages = {
  'README.md': 'docs/fr/README.md',
  'SECURITY.md': 'docs/fr/politique-de-securite.md',
  'CHANGELOG.md': 'docs/fr/changements.md',
  'CONTRIBUTING.md': 'docs/fr/contribuer.md',
  'docs/getting-started.md': 'docs/fr/demarrage.md',
  'docs/architecture.md': 'docs/fr/architecture.md',
  'docs/configuration.md': 'docs/fr/configuration.md',
  'docs/http-and-deployment.md': 'docs/fr/http-et-deploiement.md',
  'docs/access-security.md': 'docs/fr/securite-des-acces.md',
  'docs/troubleshooting.md': 'docs/fr/depannage.md',
  'docs/live-check.md': 'docs/fr/essai-reel.md',
  'docs/tools/common.md': 'docs/fr/outils/commun.md',
  'docs/tools/media-preview.md': 'docs/fr/outils/preversion-media.md',
  'docs/tools/browse.md': 'docs/fr/outils/consultation.md',
  'docs/tools/library.md': 'docs/fr/outils/bibliotheque.md',
  'docs/tools/watches-and-ratings.md': 'docs/fr/outils/visionnages-notes.md',
  'docs/tools/lists.md': 'docs/fr/outils/listes.md',
  'docs/tools/sync-and-export.md': 'docs/fr/outils/synchronisation-export.md',
};
const all = Object.entries(pages).flat();
const withoutCode = text => text.replace(/^```[\s\S]*?^```/gm, '');
const headings = text => [...withoutCode(text).matchAll(/^(#+) (.+)$/gm)];
const jsonBlocks = text => [...text.matchAll(/^```json\n([\s\S]*?)^```/gm)].map(match => JSON.parse(match[1]));

// Règle d’ancre de GitHub : minuscules, ponctuation retirée, espaces remplacés par des tirets.
function anchors(text) {
  const counts = new Map();
  return new Set(headings(text).map(([, , title]) => {
    const slug = title.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '').replaceAll(' ', '-');
    const count = counts.get(slug) ?? 0;
    counts.set(slug, count + 1);
    return count ? `${slug}-${count}` : slug;
  }));
}

function markdown(directory) {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
    const path = `${directory}/${entry.name}`;
    return entry.isDirectory() ? markdown(path) : entry.name.endsWith('.md') ? [path] : [];
  });
}

test('chaque page existe dans les deux langues, avec la même structure', () => {
  assert.deepEqual(markdown('docs').sort(), all.filter(path => path.startsWith('docs/')).sort());
  for (const [english, french] of Object.entries(pages)) {
    const link = (from, to) => relative(dirname(from), to).replaceAll('\\', '/');
    assert.ok(read(english).includes(`[Version française](${link(english, french)})`), english);
    assert.ok(read(french).includes(`[English version](${link(french, english)})`), french);
    const levels = path => headings(read(path)).map(([, marks]) => marks.length);
    assert.deepEqual(levels(french), levels(english), `titres : ${english}`);
    assert.deepEqual(jsonBlocks(read(french)), jsonBlocks(read(english)), `exemples JSON : ${english}`);
  }
});

test('les liens internes et leurs ancres existent', () => {
  for (const page of all) {
    for (const [, target] of withoutCode(read(page)).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/.test(target)) continue;
      const [path, anchor] = target.split('#');
      const file = path ? relative(root, resolve(root, dirname(page), path)) : page;
      assert.ok(existsSync(join(root, file)), `${page} : ${target}`);
      if (anchor) assert.ok(anchors(read(file)).has(decodeURIComponent(anchor)), `${page} : ${target}`);
    }
  }
});

test('chaque variable d’environnement est documentée', () => {
  const sources = readdirSync(join(root, 'src')).map(name => read(`src/${name}`)).join('\n');
  const names = new Set(sources.match(/\b(?:MCP|REFRACT)_[A-Z0-9_]+\b/g).filter(name => !name.endsWith('_FORMAT') && !documentedCodes(sources).has(name)));
  assert.ok(names.has('MCP_TOOL_PROFILE') && names.has('REFRACT_TOKEN'));
  for (const page of ['docs/configuration.md', 'docs/fr/configuration.md']) {
    assert.deepEqual([...names].filter(name => !read(page).includes(`\`${name}\``)), [], page);
  }
});

function documentedCodes(sources) {
  return new Set([...sources.matchAll(/(?:code: |^ {2})'?([A-Z][A-Z0-9_]{4,})'?(?=[,: }])/gm)].map(match => match[1]));
}

test('chaque message d’erreur du serveur figure dans le dépannage', () => {
  const codes = documentedCodes(read('src/tool-response.js'));
  assert.ok(codes.has('INVALID_TOKEN') && codes.has('MCP_ACCESS_DENIED'), [...codes].join());
  for (const page of ['docs/troubleshooting.md', 'docs/fr/depannage.md']) {
    assert.deepEqual([...codes].filter(code => !read(page).includes(`\`${code}\``)), [], page);
  }
});

test('chaque outil est documenté et ses exemples respectent son schéma', { timeout: 30_000 }, async t => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(process.stderr, 'write', () => true);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 'SERVER_ERROR' }, { status: 500 }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const factory = createServerFactory('refract-fake-test-token', { MCP_TOOL_PROFILE: 'full', MCP_EXPERIMENTAL_MEDIA: 'true', MCP_EXPERIMENTAL_MEDIA_WRITES: 'true', MCP_AUDIT_LOG: 'false', MCP_MAX_TOOL_CALLS_PER_MINUTE: '1000' });
  await factory({ era: 'legacy' }).connect(serverSide);
  const client = new Client({ name: 'docs-tests', version: '1' });
  t.after(() => client.close());
  await client.connect(clientSide);
  const names = (await client.listTools()).tools.map(tool => tool.name).sort();
  assert.equal(names.length, 37);

  for (const [readme, prefix, heading] of [['README.md', 'docs/tools/', name => `## \`${name}\``], ['docs/fr/README.md', 'docs/fr/outils/', name => `## Outil \`${name}\``]]) {
    const documents = all.filter(path => path.startsWith(prefix)).map(read).join('\n');
    for (const name of names) {
      assert.ok(documents.split('\n').includes(heading(name)), `${prefix} ${name}`);
      assert.ok(read(readme).includes(`[\`${name}\`](`), `${readme} ${name}`);
    }
  }
  const examples = all.filter(path => path.startsWith('docs/tools/')).flatMap(path => jsonBlocks(read(path)))
    .filter(block => block.method === 'tools/call').map(block => block.params);
  assert.deepEqual([...new Set(examples.map(example => example.name))].sort(), names);
  for (const example of examples) {
    const result = await client.callTool(example).catch(error => ({ content: [{ type: 'text', text: error.message }] }));
    assert.doesNotMatch(result.content?.[0]?.text ?? '', /validation|invalid arguments|not found/i, JSON.stringify(example));
  }
  assert.deepEqual(jsonBlocks(read('README.md'))[0], JSON.parse(read('examples/mcp-stdio.json')));
});
