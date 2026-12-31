import * as z from 'zod/v4';
import { t } from './language.js';
import { CHANGE_CURSOR_FORMAT, CURSOR_FORMAT, GAME_LIBRARY_STATUSES, PAGE_LIMIT, REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { daySchema } from './history-dates.js';
import { gameChangeTypes } from './game-schemas.js';
import { normalizeTitle } from './title-search.js';
import { refractErrorResponse } from './tool-response.js';

const pageFields = {
  limit: z.int().min(1).max(PAGE_LIMIT).optional().describe(t('Page size, 50 by default', 'Taille de la page, 50 par défaut')),
  cursor: z.string().regex(CURSOR_FORMAT).optional().describe(t('Opaque cursor from the previous page', 'Curseur opaque renvoyé par la page précédente')),
};
const libraryInput = z.strictObject({ ...pageFields, status: z.enum(GAME_LIBRARY_STATUSES).optional() });
const pageInput = z.strictObject(pageFields);
const listInput = z.strictObject({ ...pageFields, list_id: z.string().regex(REFRACT_ID_FORMAT) });
const calendarInput = z.strictObject({ start: daySchema.optional(), days: z.int().min(1).max(31).optional() });
const changesInput = z.strictObject({
  cursor: z.string().regex(CHANGE_CURSOR_FORMAT).optional(), limit: z.int().min(1).max(500).optional(),
}).refine(({ cursor, limit }) => cursor !== undefined || limit === undefined, { path: ['limit'], message: 'limit requires cursor' });
const detailInput = z.strictObject({ id: z.string().regex(REFRACT_ID_FORMAT).describe('ids.refract') });
const searchInput = z.strictObject({ query: z.string().min(1).max(512).refine(query => query.trim().length > 0) });

const notice = t(
  'Experimental. Refract’s preview games API may change or become unavailable. Check the tool’s required scopes.',
  'Expérimental. L’API de jeux en préversion de Refract peut changer ou devenir indisponible. Vérifiez les scopes requis par l’outil.',
);
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

export function registerGameTools(server, client) {
  function register(name, inputSchema, description, read) {
    server.registerTool(name, { inputSchema, description: notice + ' ' + description, annotations }, async (args, { signal }) => {
      try {
        const output = await read(args, signal);
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        const result = refractErrorResponse(error);
        if (error instanceof RefractError && error.status === 410 && error.code === 'SYNC_RESET_REQUIRED') {
          result.structuredContent.full_sync_required = true;
          result.content[0].text = JSON.stringify(result.structuredContent);
        }
        return result;
      }
    });
  }

  register('get_game_playthroughs', pageInput, t('Reads a page of playthroughs (history:read).', 'Consulte une page de parties (history:read).'),
    (args, signal) => client.gamePage('playthroughs', { ...args, signal }));
  register('get_game_sessions', pageInput, t('Reads a page of dated play sessions (history:read).', 'Consulte une page de séances de jeu datées (history:read).'),
    (args, signal) => client.gamePage('sessions', { ...args, signal }));
  register('get_game_ratings', pageInput, t('Reads a page of game ratings (ratings:read).', 'Consulte une page de notes de jeux (ratings:read).'),
    (args, signal) => client.gamePage('ratings', { ...args, signal }));
  register('get_list_games', listInput, t('Reads the games in a member’s list (lists:read).', 'Consulte les jeux d’une liste du membre (lists:read).'),
    ({ list_id: listId, ...args }, signal) => client.gamePage('list_games', { ...args, listId, signal }));
  register('get_game_calendar', calendarInput, t('Reads planned game releases by date (library:read).', 'Consulte les sorties de jeux prévus par date (library:read).'),
    async (args, signal) => {
      const { start, end, timezone, games } = await client.calendar({ ...args, signal });
      return { start, end, timezone, data: games };
    });
  register('get_game_stats', z.strictObject({}), t('Reads game totals (history:read).', 'Consulte les statistiques de jeux (history:read).'),
    async (_args, signal) => ({ data: (await client.stats({ signal })).games }));
  register('get_game_changes', changesInput, t(
    'Reads the sync head or one page of game changes (library:read; history:read and ratings:read for the corresponding data).',
    'Consulte le curseur de départ ou une page de changements de jeux (library:read et les scopes history:read et ratings:read pour les données concernées).',
  ), async (args, signal) => {
    const result = await client.changes({ ...args, signal, includeGames: true });
    if (args.cursor !== undefined) result.data = result.data.filter(event => gameChangeTypes.includes(event?.type));
    return result;
  });

  register('get_game_library', libraryInput, t(
    'Reads a page of games in the member’s library, optionally filtered by status (library:read).',
    'Consulte une page de la bibliothèque de jeux, avec un filtre facultatif par statut (library:read).',
  ), (args, signal) => client.gameLibraryPage({ ...args, signal }));

  register('get_game_library_entry', detailInput, t(
    'Reads one game in the member’s library by its Refract ID (library:read).',
    'Consulte un jeu de la bibliothèque par son identifiant Refract (library:read).',
  ), async ({ id }, signal) => ({ data: await client.gameLibraryEntry(id, { signal }) }));

  register('search_games', searchInput, t(
    'Finds games by title in the member’s own library (library:read).',
    'Recherche par titre les jeux présents dans la bibliothèque du membre (library:read).',
  ), async ({ query }, signal) => {
    const needle = normalizeTitle(query);
    const data = [];
    for await (const page of client.gameLibraryPages({ signal })) {
      for (const game of page) {
        if (!normalizeTitle(game?.title).includes(needle) && !normalizeTitle(game?.original_title).includes(needle)) continue;
        if (data.length === PAGE_LIMIT) {
          return { data, truncated: true, message: t(
            'More than 200 games match. Use a more precise title.',
            'Plus de 200 jeux correspondent. Précisez le titre.',
          ) };
        }
        data.push(game);
      }
    }
    return data.length ? { data } : { data, message: t(
      'No game in the member’s library matches that title.',
      'Aucun jeu de la bibliothèque ne correspond à ce titre.',
    ) };
  });
}
