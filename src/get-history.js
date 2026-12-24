import * as z from 'zod/v4';
import { daySchema, watchedDay } from './history-dates.js';
import { t } from './language.js';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const inputSchema = z.strictObject({
  limit: z.number().int().min(1).max(200).optional().describe(t('Turns on paging; page size from 1 to 200, 50 by default', 'Active une page ; taille de 1 à 200, 50 par défaut')),
  cursor: z.string().regex(/^(?:m_[A-Za-z0-9_-]{1,512}|e_(?:[A-Za-z0-9_-]{1,512})?)$/).optional().describe(t('Turns on paging; cursor from the previous page, same dates', 'Active une page ; curseur de la page précédente, mêmes dates')),
  from: daySchema.optional().describe(t('First day included, in YYYY-MM-DD format', 'Premier jour inclus, au format YYYY-MM-DD')),
  to: daySchema.optional().describe(t('Last day included, in YYYY-MM-DD format', 'Dernier jour inclus, au format YYYY-MM-DD')),
}).refine(
  ({ from, to }) => from === undefined || to === undefined || from <= to,
  { path: ['to'], message: t('to must be the same as or later than from.', 'to doit être postérieur ou égal à from.') },
);

const collections = [
  { name: 'movies', workField: 'movie', workType: 'movie', type: 'movie_play' },
  { name: 'episodes', workField: 'show', workType: 'show', type: 'episode_watch' },
];

function compareWatchedDays(left, right) {
  if (left.day === right.day) return 0;
  if (left.day === null) return 1;
  if (right.day === null) return -1;
  return left.day > right.day ? -1 : 1;
}

export function registerGetHistory(server, client) {
  server.registerTool(
    'get_history',
    {
      description: t('Reads the Refract history of movies, shows and anime, newest watch day first. Large volumes: limit and cursor (Refract order) (scope history:read).', 'Consulte l’historique des films, séries et animes Refract, par jour de visionnage décroissant. Gros volumes : limit et cursor (ordre Refract) (scope history:read).'),
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ from, to, limit, cursor }, { signal }) => {
      if (limit !== undefined || cursor !== undefined) {
        try {
          const isEpisodes = cursor?.startsWith('e_') ?? false;
          const collection = isEpisodes ? collections[1] : collections[0];
          const upstreamCursor = cursor ? cursor.slice(2) || undefined : undefined;
          const page = await client.historyPage(collection.name, { limit: limit ?? 50, cursor: upstreamCursor, signal });
          const data = [];
          for (const item of page.data) {
            if (!knownReadEntry(collection.name, item) || item?.[collection.workField]?.type !== collection.workType) continue;
            const day = watchedDay(item.watched_at);
            if (from !== undefined && (day === null || day < from)) continue;
            if (to !== undefined && (day === null || day > to)) continue;
            data.push({ ...item, type: collection.type });
          }
          const nextCursor = page.next_cursor !== null ? `${isEpisodes ? 'e' : 'm'}_${page.next_cursor}` : (isEpisodes ? null : 'e_');
          const output = { data, next_cursor: nextCursor, has_more: nextCursor !== null };
          return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
        } catch (error) {
          return refractErrorResponse(error);
        }
      }
      const history = [];
      try {
        for (const { name, workField, workType, type } of collections) {
          for await (const page of client.historyPages(name, { signal })) {
            for (const item of page) {
              if (!knownReadEntry(name, item) || item?.[workField]?.type !== workType) continue;
              const day = watchedDay(item.watched_at);
              if (from !== undefined && (day === null || day < from)) continue;
              if (to !== undefined && (day === null || day > to)) continue;
              history.push({ day, entry: { ...item, type } });
            }
          }
        }
      } catch (error) {
        return refractErrorResponse(error);
      }

      history.sort(compareWatchedDays);
      const output = { data: history.map(({ entry }) => entry) };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    },
  );
}
