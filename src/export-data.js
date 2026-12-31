import { createHash } from 'node:crypto';
import * as z from 'zod/v4';
import { CURSOR_FORMAT, PAGE_LIMIT, REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { daySchema, watchedDay } from './history-dates.js';
import { listPageSchema } from './get-lists.js';
import { listItemPageSchema } from './get-list-items.js';
import { t } from './language.js';
import { refractErrorResponse } from './tool-response.js';
import { exportRowSchemas } from './output-schemas.js';
import { knownReadEntry } from './read-compatibility.js';

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 2000;
// Borne du résultat MCP sérialisé, texte et structuredContent compris.
const MAX_RESULT_BYTES = 900 * 1024;
// Marge pour l’enveloppe JSON et le curseur.
const ENVELOPE_BYTES = 4096;
// Pages Refract lues au plus par appel.
const MAX_UPSTREAM_PAGES = 20;

const inputSchema = z.strictObject({
  dataset: z.enum(Object.keys(exportRowSchemas)).default('library')
    .describe(t('Collection to export, library by default.', 'Collection à exporter, library par défaut.')),
  format: z.enum(['json', 'csv']).default('json').describe(t('Export format, json by default.', 'Format de l’export, json par défaut.')),
  list_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).optional()
    .describe(t('List ID, required for list_items and list_games.', 'Identifiant de la liste, requis pour list_items et list_games.')),
  limit: z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT)
    .describe(t(
      'Maximum number of rows per page, 500 by default, 2000 at most. The page may be shorter.',
      'Nombre maximal de lignes par page, 500 par défaut, 2000 au plus. La page peut être plus courte.',
    )),
  cursor: z.string().min(1).max(2048).optional()
    .describe(t(
      'next_cursor from the previous page, with the same dataset, format, list_id, from, and to.',
      'next_cursor de la page précédente, avec les mêmes dataset, format, list_id, from et to.',
    )),
  from: daySchema.optional().describe(t('history only: first day included, in YYYY-MM-DD format.', 'history uniquement : premier jour inclus, au format YYYY-MM-DD.')),
  to: daySchema.optional().describe(t('history only: last day included, in YYYY-MM-DD format.', 'history uniquement : dernier jour inclus, au format YYYY-MM-DD.')),
}).refine(({ dataset, list_id }) => (['list_items', 'list_games'].includes(dataset)) === (list_id !== undefined), {
  path: ['list_id'], message: t('list_id is required only for list_items and list_games.', 'list_id est requis uniquement pour list_items et list_games.'),
}).refine(({ dataset, from, to }) => dataset === 'history' || (from === undefined && to === undefined), {
  path: ['from'], message: t('from and to are reserved for dataset=history.', 'from et to sont réservés à dataset=history.'),
}).refine(({ from, to }) => from === undefined || to === undefined || from <= to, {
  path: ['to'], message: t('to must be on or after from.', 'to doit être postérieur ou égal à from.'),
});

const library = [
  'type', 'is_anime', 'ids', 'title', 'original_title', 'year', 'status', 'rewatch_count',
  'added_at', 'updated_at', 'progress', 'revisit',
];
const columns = {
  library,
  watchlist: library,
  history: [
    'type', 'id', 'movie', 'kind', 'show', 'episode', 'episode_tmdb_id', 'watched_at',
    'rewatch_count', 'is_special', 'runtime_minutes',
  ],
  ratings: ['target', 'value', 'work', 'episode', 'completed_on', 'rated_at', 'updated_at'],
  lists: ['id', 'name', 'description', 'visibility', 'is_smart', 'item_count', 'url', 'created_at', 'updated_at'],
  list_items: ['type', 'is_anime', 'ids', 'title', 'original_title', 'year', 'position', 'note', 'added_at'],
  game_library: ['type', 'ids', 'title', 'original_title', 'year', 'status', 'owned', 'rating', 'replay_count', 'added_at', 'updated_at', 'last_played_at', 'play', 'replay'],
  game_playthroughs: ['game', 'run_number', 'state', 'playtime_minutes', 'progress_percent', 'target', 'ownership', 'edition_id', 'platforms', 'started_on', 'finished_on', 'updated_at'],
  game_sessions: ['id', 'game', 'played_at', 'minutes', 'source', 'platform', 'store'],
  game_ratings: ['game', 'value', 'completed_on', 'rated_at', 'updated_at'],
  list_games: ['type', 'ids', 'title', 'original_title', 'year', 'position', 'note', 'added_at'],
};

function csvCell(value) {
  if (value == null) return '';
  let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  // eslint-disable-next-line no-control-regex -- les caractères de contrôle en tête font partie de la neutralisation des formules
  if (typeof value === 'string' && /^[\s\u0000-\u001f\u007f-\u009f\p{Cf}]*[=+@\-＝＋＠－\t\r\n]/u.test(value)) {
    text = "'" + text;
  }
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

const historyCollections = [
  { collection: 'movies', field: 'movie', workType: 'movie', type: 'movie_play' },
  { collection: 'episodes', field: 'show', workType: 'show', type: 'episode_watch' },
];

function invalidResponse(message) {
  return new RefractError(message, { code: 'INVALID_RESPONSE' });
}

// Une page Refract de 200 entrées au plus : le décalage du curseur d’export reste stable.
async function fetchPage(client, dataset, listId, collection, cursor, signal) {
  const options = { cursor: cursor ?? undefined, limit: PAGE_LIMIT, signal };
  switch (dataset) {
    case 'library': {
      const page = await client.libraryPage(options);
      if (client.containsCredential(JSON.stringify(page.data))) throw invalidResponse('Invalid Refract page.');
      return page;
    }
    case 'watchlist': return client.watchlistPage(options);
    case 'game_library': return client.gameLibraryPage(options);
    case 'game_playthroughs': return client.gamePage('playthroughs', options);
    case 'game_sessions': return client.gamePage('sessions', options);
    case 'game_ratings': return client.gamePage('ratings', options);
    case 'list_games': return client.gamePage('list_games', { ...options, listId });
    case 'ratings': return client.ratingsPage(options);
    case 'history': {
      const { collection: name, field, workType, type } = historyCollections[collection];
      const page = await client.historyPage(name, options);
      // null conserve la position des entrées écartées.
      const data = page.data.map((entry) => (knownReadEntry(name, entry) && entry?.[field]?.type === workType ? { ...entry, type } : null));
      return { ...page, data };
    }
    default: {
      const isLists = dataset === 'lists';
      const raw = isLists ? await client.lists(options) : await client.listItems(listId, options);
      const parsed = (isLists ? listPageSchema : listItemPageSchema).safeParse(raw);
      if (!parsed.success) throw invalidResponse('Invalid Refract list page.');
      return parsed.data;
    }
  }
}

// Le curseur ne contient que la position : collection, curseur Refract et décalage dans la page.
// L’empreinte le lie au jeu, au format et aux filtres et détecte une altération.
const positionSchema = z.tuple([
  z.number().int().min(0).max(1),
  z.string().regex(CURSOR_FORMAT).nullable(),
  z.number().int().min(0).max(PAGE_LIMIT - 1),
]);

function fingerprint(body, { dataset, format, list_id, from, to }) {
  return createHash('sha256').update(JSON.stringify([body, dataset, format, list_id ?? null, from ?? null, to ?? null]))
    .digest('base64url').slice(0, 16);
}

function encodeCursor({ collection, cursor, offset }, args) {
  const body = Buffer.from(JSON.stringify([collection, cursor, offset])).toString('base64url');
  return `${body}.${fingerprint(body, args)}`;
}

function decodeCursor(value, args) {
  const invalid = () => new RefractError('Invalid export cursor.', { code: 'INVALID_CURSOR' });
  const [body, check, extra] = value.split('.');
  if (extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(body) || check !== fingerprint(body, args)) throw invalid();
  let decoded;
  try {
    decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  const parsed = positionSchema.safeParse(decoded);
  if (!parsed.success || (args.dataset !== 'history' && parsed.data[0] !== 0)) throw invalid();
  const [collection, cursor, offset] = parsed.data;
  return { collection, cursor, offset };
}

function includeEntry(dataset, entry) {
  if (!knownReadEntry(dataset, entry)) return false;
  if (dataset === 'library' || dataset === 'watchlist') {
    return ['movie', 'show'].includes(entry?.type) && (dataset !== 'watchlist' || entry.status === 'planned');
  }
  if (dataset === 'ratings') {
    if (!['movie', 'show', 'episode'].includes(entry?.target)) return false;
    if (!Number.isInteger(entry.value) || entry.value < 1 || entry.value > 10) {
      throw new RefractError('Invalid Refract rating value.', { code: 'INVALID_RESPONSE' });
    }
  }
  return true;
}

// Octets du texte une fois placé dans une chaîne JSON.
const escapedBytes = (text) => Buffer.byteLength(JSON.stringify(text), 'utf8') - 2;

function inPeriod(entry, from, to) {
  if (from === undefined && to === undefined) return true;
  const day = watchedDay(entry.watched_at);
  return day !== null && (from === undefined || day >= from) && (to === undefined || day <= to);
}

async function readPage(client, args, signal, maxBytes) {
  const { dataset, format, list_id, from, to, limit, cursor } = args;
  const fields = columns[dataset];
  const header = format === 'csv' ? fields.join(',') : '';
  const separator = format === 'csv' ? '\r\n' : ',';
  const collections = dataset === 'history' ? historyCollections.length : 1;
  let position = cursor === undefined ? { collection: 0, cursor: null, offset: 0 } : decodeCursor(cursor, args);
  const rows = [];
  const seen = new Set();
  // Le contenu figure deux fois dans le résultat : texte et structuredContent.
  let bytes = ENVELOPE_BYTES + 2 * escapedBytes(header);

  for (let pages = 0; position !== null && pages < MAX_UPSTREAM_PAGES; pages += 1) {
    const { collection, cursor: upstream, offset } = position;
    const page = await fetchPage(client, dataset, list_id, collection, upstream, signal);
    const nextKey = `${collection}:${page.next_cursor}`;
    if (page.next_cursor !== null && (page.next_cursor === upstream || seen.has(nextKey))) {
      throw invalidResponse('Repeated Refract cursor.');
    }
    seen.add(nextKey);
    let following = null;
    if (page.next_cursor !== null) following = { collection, cursor: page.next_cursor, offset: 0 };
    else if (collection + 1 < collections) following = { collection: collection + 1, cursor: null, offset: 0 };

    for (let index = offset; index < page.data.length; index += 1) {
      const entry = page.data[index];
      if (entry === null || !includeEntry(dataset, entry) || !inPeriod(entry, from, to)) continue;
      const parsed = exportRowSchemas[dataset].safeParse(entry);
      if (!parsed.success) throw invalidResponse('Invalid Refract row.');
      const row = format === 'json' ? JSON.stringify(parsed.data)
        : fields.map((field) => csvCell(parsed.data[field])).join(',');
      const size = 2 * escapedBytes(separator + row);
      // Au moins une ligne par page, pour toujours avancer.
      if (rows.length > 0 && bytes + size > maxBytes) {
        return { rows, header, next: { collection, cursor: upstream, offset: index } };
      }
      rows.push(row);
      bytes += size;
      if (rows.length === limit) {
        const next = index + 1 < page.data.length ? { collection, cursor: upstream, offset: index + 1 } : following;
        return { rows, header, next };
      }
    }
    position = following;
  }
  return { rows, header, next: position };
}

export function registerExportData(server, client, resultLimit = Infinity) {
  // Une marge de 10 % évite qu’une page atteigne MCP_MAX_RESULT_BYTES.
  const maxBytes = Math.min(MAX_RESULT_BYTES, resultLimit * 0.9);
  server.registerTool('export_data', {
    description: t(
      'Exports Refract data as JSON or CSV, in pages: while has_more is true, call again with cursor=next_cursor and the same arguments, even if the page is empty (library:read, history:read, ratings:read, or lists:read scopes depending on the dataset).',
      'Exporte les données Refract en JSON ou CSV, par pages : tant que has_more est vrai, rappeler avec cursor=next_cursor et les mêmes arguments, même si la page est vide (scopes library:read, history:read, ratings:read ou lists:read selon le jeu).',
    ),
    inputSchema, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async (args, { signal }) => {
    const { dataset, format } = args;
    try {
      const { rows, header, next } = await readPage(client, args, signal, maxBytes);
      const content = format === 'json' ? `[${rows.join(',')}]` : [header, ...rows].join('\r\n');
      const nextCursor = next === null ? null : encodeCursor(next, args);
      return {
        structuredContent: {
          data: { dataset, format, count: rows.length, content },
          next_cursor: nextCursor, has_more: nextCursor !== null,
        },
        content: [{ type: 'text', text: content }],
      };
    } catch (error) {
      return refractErrorResponse(error);
    }
  });
}
