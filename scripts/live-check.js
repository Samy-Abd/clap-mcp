import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

// Vérification manuelle sur un vrai compte : lecture seule uniquement.
// Ce script n'affiche jamais de titre, note, date, identifiant, contenu personnel ni jeton.

const root = fileURLToPath(new URL('../', import.meta.url));
const defaultServerArgs = ['src/index.js'];

const scopeByTool = Object.freeze({
  get_library: 'library:read', get_library_entry: 'library:read', search_library: 'library:read',
  get_watchlist: 'library:read', get_calendar: 'library:read',
  get_history: 'history:read', get_up_next: 'history:read', get_stats: 'history:read', get_analytics: 'history:read',
  get_ratings: 'ratings:read',
  get_lists: 'lists:read', get_list_items: 'lists:read',
  get_changes: 'library:read, history:read et ratings:read selon les données',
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
  const token = env.REFRACT_TOKEN;
  if (typeof token !== 'string' || token.trim() === '') {
    write('REFRACT_TOKEN est absent de l’environnement. Définissez-le avant de lancer ce script (voir docs/fr/essai-reel.md).');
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
  const counts = { OK: 0, 'IGNORÉ': 0, 'ÉCHEC': 0 };
  let availableTools;
  try {
    await client.connect(transport);
    availableTools = new Set((await client.listTools()).tools.map((tool) => tool.name));
  } catch {
    write('Impossible de démarrer le serveur MCP local.');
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
      return { failed: true, code: 'OUTIL_ABSENT', ms: 0 };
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
      return { failed: true, code: 'ERREUR_CLIENT', ms: Math.round(performance.now() - begin) };
    }
  }

  // Lance un outil ; `skip` renvoie une raison d'ignorer l'appel, `count` compte les éléments lus.
  async function step(name, args, { skip, count = countOf, label = name } = {}) {
    const reason = skip?.();
    if (reason) {
      report('IGNORÉ', label, reason);
      return undefined;
    }
    const outcome = await invoke(name, args);
    if (outcome.failed) {
      const scope = outcome.code === 'INSUFFICIENT_SCOPE'
        ? `scope à ajouter : ${scopeByTool[name] ?? scopeByDataset[args?.dataset] ?? 'inconnu'}`
        : '';
      const request = outcome.requestId ? `request_id ${outcome.requestId}` : '';
      report('ÉCHEC', label, [outcome.code, request, scope].filter(Boolean).join(' – '));
      return undefined;
    }
    const total = count(outcome.data);
    const summary = total === null ? '' : `${total} élément(s), `;
    report('OK', label, `${summary}${outcome.ms} ms`);
    return outcome.data;
  }

  try {
    const library = await step('get_library', { limit: 5 });
    const firstEntry = library?.data?.[0];
    const libraryReason = () => (library === undefined ? 'get_library a échoué, rien à lire' : 'bibliothèque vide, rien à lire');
    await step('get_library_entry', { id: firstEntry?.ids?.refract }, {
      skip: () => (firstEntry?.ids?.refract ? undefined : libraryReason()),
    });
    const word = library?.data?.map((item) => firstWord(item.title)).find(Boolean);
    await step('search_library', { query: word }, {
      skip: () => (word ? undefined : (firstEntry ? 'aucun titre exploitable' : libraryReason())),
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
      skip: () => (list?.id ? undefined : 'aucune liste ordinaire (listes intelligentes exclues)'),
    });

    const head = await step('get_changes', {}, { label: 'get_changes (tête)', count: () => null });
    await step('get_changes', { cursor: head?.cursor, limit: 5 }, {
      label: 'get_changes (page)',
      skip: () => (head?.cursor ? undefined : 'pas de curseur reçu'),
    });

    await step('export_data', { dataset: 'library', format: 'json', limit: 5 }, { count: (data) => data?.data?.count ?? null });
  } finally {
    await client.close().catch(() => {});
  }

  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  write(`Total : ${counts.OK} OK, ${counts['IGNORÉ']} IGNORÉ, ${counts['ÉCHEC']} ÉCHEC (${seconds} s).`);
  return counts['ÉCHEC'] > 0 ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = await runLiveCheck();
}
