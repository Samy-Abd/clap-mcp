import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { assertLanguage, t } from '../src/language.js';

// Vérification manuelle sur un vrai compte : lecture seule uniquement.
// Ce script n'affiche jamais de titre, note, date, identifiant, contenu personnel ni jeton.

const root = fileURLToPath(new URL('../', import.meta.url));
const defaultServerArgs = ['src/index.js'];
const SKIPPED = t('SKIPPED', 'IGNORÉ');
const FAILED = t('FAILED', 'ÉCHEC');

const scopeByTool = Object.freeze({
  get_library: 'library:read', get_library_entry: 'library:read', search_library: 'library:read',
  get_watchlist: 'library:read', get_calendar: 'library:read',
  get_history: 'history:read', get_up_next: 'history:read', get_stats: 'history:read', get_analytics: 'history:read',
  get_ratings: 'ratings:read',
  get_lists: 'lists:read', get_list_items: 'lists:read',
  get_changes: t('library:read, history:read and ratings:read depending on the data', 'library:read, history:read et ratings:read selon les données'),
});
const scopeByDataset = Object.freeze({ library: 'library:read', lists: 'lists:read' });

function daysAgo(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function countOf(data) {
  return Array.isArray(data?.data) ? data.data.length : null;
}

function firstWord(title) {
  return typeof title === 'string' ? title.split(/[\s:,.!?-]+/).find((word) => word.length >= 3) : undefined;
}

export async function runLiveCheck({
  env = process.env,
  serverArgs = defaultServerArgs,
  write = (line) => process.stdout.write(`${line}\n`),
} = {}) {
  try {
    assertLanguage(env);
  } catch (error) {
    write(error.message);
    return 1;
  }
  const token = env.REFRACT_TOKEN;
  if (typeof token !== 'string' || token.trim() === '') {
    write(t('REFRACT_TOKEN is missing from the environment. Set it before running this script (see docs/live-check.md).', 'REFRACT_TOKEN est absent de l’environnement. Définissez-le avant de lancer ce script (voir docs/fr/essai-reel.md).'));
    return 1;
  }

  const client = new Client({ name: 'clap-mcp-live-check', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: serverArgs,
    cwd: root,
    env: { ...env, MCP_TOOL_PROFILE: 'read-only', MCP_EXPORT_DATASETS: 'lists,library' },
    stderr: 'ignore',
  });

  const started = performance.now();
  const counts = { OK: 0, [SKIPPED]: 0, [FAILED]: 0 };
  let availableTools;
  try {
    await client.connect(transport);
    availableTools = new Set((await client.listTools()).tools.map((tool) => tool.name));
  } catch {
    write(t('Cannot start the local MCP server.', 'Impossible de démarrer le serveur MCP local.'));
    await client.close().catch(() => {});
    return 1;
  }

  function report(status, name, detail) {
    counts[status] += 1;
    write(`${status.padEnd(7)} ${name.padEnd(18)} ${detail}`);
  }

  async function invoke(name, args) {
    const begin = performance.now();
    if (!availableTools.has(name)) {
      return { failed: true, code: 'TOOL_MISSING', ms: 0 };
    }
    try {
      const result = await client.callTool({ name, arguments: args });
      const ms = Math.round(performance.now() - begin);
      if (result.isError) {
        const { code = 'REFRACT_ERROR', request_id: requestId } = result.structuredContent ?? {};
        return { failed: true, code, requestId, ms };
      }
      return { failed: false, data: result.structuredContent, ms };
    } catch {
      return { failed: true, code: 'CLIENT_ERROR', ms: Math.round(performance.now() - begin) };
    }
  }

  // Lance un outil ; `skip` renvoie une raison d'ignorer l'appel, `count` compte les éléments lus.
  async function step(name, args, { skip, count = countOf, label = name } = {}) {
    const reason = skip?.();
    if (reason) {
      report(SKIPPED, label, reason);
      return undefined;
    }
    const outcome = await invoke(name, args);
    if (outcome.failed) {
      const scope = outcome.code === 'INSUFFICIENT_SCOPE'
        ? `${t('scope to add:', 'scope à ajouter :')} ${scopeByTool[name] ?? scopeByDataset[args?.dataset] ?? t('unknown', 'inconnu')}`
        : '';
      const request = outcome.requestId ? `request_id ${outcome.requestId}` : '';
      report(FAILED, label, [outcome.code, request, scope].filter(Boolean).join(' – '));
      return undefined;
    }
    const total = count(outcome.data);
    const summary = total === null ? '' : `${total} ${t('item(s)', 'élément(s)')}, `;
    report('OK', label, `${summary}${outcome.ms} ms`);
    return outcome.data;
  }

  try {
    const library = await step('get_library', { limit: 5 });
    const firstEntry = library?.data?.[0];
    const libraryReason = () => (library === undefined ? t('get_library failed, nothing to read', 'get_library a échoué, rien à lire') : t('empty library, nothing to read', 'bibliothèque vide, rien à lire'));
    await step('get_library_entry', { id: firstEntry?.ids?.refract }, {
      skip: () => (firstEntry?.ids?.refract ? undefined : libraryReason()),
    });
    const word = library?.data?.map((item) => firstWord(item.title)).find(Boolean);
    await step('search_library', { query: word }, {
      skip: () => (word ? undefined : (firstEntry ? t('no usable title', 'aucun titre exploitable') : libraryReason())),
    });
    await step('get_history', { limit: 5 });
    await step('get_ratings', { limit: 5 });
    await step('get_up_next', { limit: 5 });
    await step('get_watchlist', { limit: 5 });
    await step('get_stats', {}, { count: () => null });
    await step('get_analytics', { from: daysAgo(30), to: daysAgo(0), group_by: 'month' }, { count: () => null });
    await step('get_calendar', { days: 7 });

    const lists = await step('get_lists', { limit: 5 });
    const list = lists?.data?.find((entry) => entry.is_smart === false);
    await step('get_list_items', { id: list?.id, limit: 5 }, {
      skip: () => (list?.id ? undefined : t('no regular list (smart lists excluded)', 'aucune liste ordinaire (listes intelligentes exclues)')),
    });

    const head = await step('get_changes', {}, { label: t('get_changes (head)', 'get_changes (tête)'), count: () => null });
    await step('get_changes', { cursor: head?.cursor, limit: 5 }, {
      label: 'get_changes (page)',
      skip: () => (head?.cursor ? undefined : t('no cursor received', 'pas de curseur reçu')),
    });

    await step('export_data', { dataset: 'library', format: 'json', limit: 5 }, { count: (data) => data?.data?.count ?? null });
  } finally {
    await client.close().catch(() => {});
  }

  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  write(`${t('Total:', 'Total :')} ${counts.OK} OK, ${counts[SKIPPED]} ${SKIPPED}, ${counts[FAILED]} ${FAILED} (${seconds} s).`);
  return counts[FAILED] > 0 ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = await runLiveCheck();
}
