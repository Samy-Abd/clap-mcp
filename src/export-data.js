import * as z from 'zod/v4';
import { PAGE_LIMIT, REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { listPageSchema } from './get-lists.js';
import { listItemPageSchema } from './get-list-items.js';
import { refractErrorResponse } from './tool-response.js';
import { exportRowSchemas } from './output-schemas.js';
import { knownReadEntry } from './read-compatibility.js';

const inputSchema = z.strictObject({
  dataset: z.enum(['library', 'watchlist', 'history', 'ratings', 'lists', 'list_items']).default('library')
    .describe('Collection à exporter, library par défaut.'),
  format: z.enum(['json', 'csv']).default('json').describe('Format de l’export, json par défaut.'),
  list_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).optional()
    .describe('Identifiant de la liste, requis uniquement pour list_items.'),
}).refine(({ dataset, list_id }) => (dataset === 'list_items') === (list_id !== undefined), {
  path: ['list_id'], message: 'list_id est requis uniquement pour list_items.',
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
};

function csvCell(value) {
  if (value == null) return '';
  let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (typeof value === 'string' && /^[\s\u0000-\u001f\u007f-\u009f\p{Cf}]*[=+@\-＝＋＠－\t\r\n]/u.test(value)) {
    text = "'" + text;
  }
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

function toCsv(dataset, rows) {
  const fields = columns[dataset];
  return [
    fields.join(','),
    ...rows.map((row) => fields.map((field) => csvCell(row[field])).join(',')),
  ].join('\r\n');
}

async function* listPages(client, dataset, listId, signal) {
  let cursor;
  const seen = new Set();
  const isLists = dataset === 'lists';
  const schema = isLists ? listPageSchema : listItemPageSchema;
  for (;;) {
    const options = { cursor, limit: PAGE_LIMIT, signal };
    const raw = isLists ? await client.lists(options) : await client.listItems(listId, options);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new RefractError('Page de liste Refract invalide.', { code: 'INVALID_RESPONSE' });
    const page = parsed.data;
    if (seen.has(page.next_cursor)) {
      throw new RefractError('Curseur Refract répété.', { code: 'INVALID_RESPONSE' });
    }
    yield page.data;
    if (page.next_cursor === null) return;
    seen.add(page.next_cursor);
    cursor = page.next_cursor;
  }
}

async function* historyPages(client, signal) {
  const collections = [
    { collection: 'movies', field: 'movie', workType: 'movie', type: 'movie_play' },
    { collection: 'episodes', field: 'show', workType: 'show', type: 'episode_watch' },
  ];
  for (const { collection, field, workType, type } of collections) {
    for await (const page of client.historyPages(collection, { signal })) {
      yield page.filter((entry) => knownReadEntry(collection, entry) && entry?.[field]?.type === workType).map((entry) => ({ ...entry, type }));
    }
  }
}

function datasetPages(client, dataset, listId, signal) {
  switch (dataset) {
    case 'library': return client.libraryPages({ signal, rejectToken: true });
    case 'watchlist': return client.watchlistPages({ signal });
    case 'history': return historyPages(client, signal);
    case 'ratings': return client.ratingsPages({ signal, rejectToken: true });
    default: return listPages(client, dataset, listId, signal);
  }
}

function includeEntry(dataset, entry) {
  if (!knownReadEntry(dataset, entry)) return false;
  if (dataset === 'library' || dataset === 'watchlist') {
    return ['movie', 'show'].includes(entry?.type) && (dataset !== 'watchlist' || entry.status === 'planned');
  }
  if (dataset === 'ratings') {
    if (!['movie', 'show', 'episode'].includes(entry?.target)) return false;
    if (!Number.isInteger(entry.value) || entry.value < 1 || entry.value > 10) {
      throw new RefractError('Valeur de note Refract invalide.', { code: 'INVALID_RESPONSE' });
    }
  }
  return true;
}

export function registerExportData(server, client) {
  server.registerTool('export_data', {
    description: 'Exporte localement les données Refract en JSON ou CSV (scopes library:read, history:read, ratings:read ou lists:read selon le jeu).',
    inputSchema, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async ({ dataset, format, list_id }, { signal }) => {
    const rows = [];
    try {
      for await (const page of datasetPages(client, dataset, list_id, signal)) {
        for (const entry of page) {
          if (!includeEntry(dataset, entry)) continue;
          const parsed = exportRowSchemas[dataset].safeParse(entry);
          if (!parsed.success) throw new RefractError('Ligne Refract invalide.', { code: 'INVALID_RESPONSE' });
          rows.push(parsed.data);
        }
      }
      const content = format === 'json' ? JSON.stringify(rows) : toCsv(dataset, rows);
      return {
        structuredContent: { data: { dataset, format, count: rows.length, content } },
        content: [{ type: 'text', text: content }],
      };
    } catch (error) {
      return refractErrorResponse(error);
    }
  });
}
