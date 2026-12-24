// Un stockage d’approbations inutilisable doit être expliqué, sans jamais laisser passer une écriture.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createPendingConfirmations } from '../src/pending-confirmations.js';
import { createServerFactory } from '../src/server.js';

const calls = {
  create_list: { name: 'Test', visibility: 'public' },
  update_list: { id: 'list_a', visibility: 'public' },
  delete_list: { id: 'list_a' },
  modify_list_items: { id: 'list_a', item_id: 'm_a', action: 'remove' },
  reorder_list: { id: 'list_a', ids: ['m_a'] },
  log_watch: { type: 'movie', id: 'm_a' },
  set_rating: { target: 'movie', id: 'm_a', value: 8, visibility: 'public' },
  set_status: { id: 'm_a', status: 'completed' },
  set_watchlist: { id: 'm_a', action: 'remove' },
  remove_from_library: { id: 'm_a' },
  remove_rating: { target: 'movie', id: 'm_a' },
  remove_watch: { type: 'episode_watch', show_id: 's_a', season: 1, number: 1 },
};
const unavailable = { code: 'APPROVAL_STORAGE_UNAVAILABLE' };

async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'clap-approvals-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('verrou resté en place, fichier abîmé ou emplacement impossible', async t => {
  const dir = await directory(t);
  const pending = createPendingConfirmations({ dir, secret: 'fake', key: 'test' });
  const id = pending.issue('cible');
  const [file] = await readdir(dir);
  const lock = join(dir, file.replace('.json', '.lock'));

  await mkdir(lock);
  assert.throws(() => pending.issue('cible'), unavailable);
  assert.throws(() => pending.consume(id, 'cible'), unavailable);
  await rm(lock, { recursive: true });
  await rename(join(dir, file), join(dir, 'copie'));
  await writeFile(join(dir, file), '{}');
  assert.throws(() => pending.consume(id, 'cible'), unavailable);
  await rm(join(dir, file));
  await rename(join(dir, 'copie'), join(dir, file));
  assert.equal(pending.consume(id, 'cible').id, id, 'l’accord intact reste utilisable après réparation');

  assert.throws(() => createPendingConfirmations({ dir: join(dir, file, 'sous-dossier'), secret: 'fake', key: 'test' }),
    /MCP_APPROVAL_STATE_DIR .* cannot be created\./);
});

test('chaque outil à approbation signale le stockage et n’écrit rien', { timeout: 30_000 }, async t => {
  const dir = await directory(t);
  const writes = [];
  t.mock.method(process.stderr, 'write', () => true);
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if ((options.method ?? 'GET') !== 'GET') writes.push(pathname);
    return pathname === '/v1/lists'
      ? Response.json({ data: [], has_more: false, next_cursor: null })
      : Response.json({ code: 'NOT_FOUND' }, { status: 404 });
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const factory = createServerFactory('refract-fake-test-token', { MCP_TOOL_PROFILE: 'full', MCP_AUDIT_LOG: 'false', MCP_APPROVAL_STATE_DIR: dir });
  await factory({ era: 'legacy' }).connect(serverSide);
  const client = new Client({ name: 'approval-storage-tests', version: '1' }, { capabilities: { elicitation: { form: {} } } });
  t.after(() => client.close());
  client.setRequestHandler('elicitation/create', async () => ({ action: 'accept', content: { confirm: true } }));
  await client.connect(clientSide);

  // Toute création de verrou échoue : le dossier a été remplacé par un fichier.
  await rm(dir, { recursive: true });
  await writeFile(dir, '');
  for (const [name, args] of Object.entries(calls)) {
    const { isError, structuredContent } = await client.callTool({ name, arguments: args });
    assert.equal(isError, true, name);
    assert.equal(structuredContent.code, unavailable.code, name);
    assert.match(structuredContent.message, /MCP_APPROVAL_STATE_DIR/, name);
    assert.ok(!JSON.stringify(structuredContent).includes(dir), name);
  }
  assert.deepEqual(writes, []);
});
