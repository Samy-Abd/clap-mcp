import * as z from 'zod/v4';
import { t } from './language.js';
import { CURSOR_FORMAT } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const inputSchema = z.strictObject({
  limit: z.number().int().min(1).max(200).optional().describe(t('Turns on paging; page size from 1 to 200, 50 by default', 'Active une page ; taille de 1 à 200, 50 par défaut')),
  cursor: z.string().regex(CURSOR_FORMAT).optional().describe(t('Turns on paging; cursor from the previous page, same filters', 'Active une page ; curseur de la page précédente, mêmes filtres')),
  type: z.enum(['movie', 'show']).optional().describe(t('Movies or shows', 'Films ou séries')),
  anime: z.boolean().optional().describe(t('true for anime, false for other titles', 'true pour les animes, false pour les autres œuvres')),
});

export function registerGetWatchlist(server, client) {
  server.registerTool(
    'get_watchlist',
    {
      description: t('Reads the movies, shows and anime planned in the Refract watchlist. Large volumes: limit and cursor (scope library:read).', 'Consulte les films, séries et animes prévus dans la watchlist Refract. Gros volumes : limit et cursor (scope library:read).'),
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ type, anime, limit, cursor }, { signal }) => {
      if (limit !== undefined || cursor !== undefined) {
        try {
          const page = await client.watchlistPage({ type, anime, limit: limit ?? 50, cursor, signal });
          const data = [];
          for (const item of page.data) {
            if (knownReadEntry('watchlist', item) && item.status === 'planned') data.push(item);
          }
          const output = { data, next_cursor: page.next_cursor, has_more: page.has_more };
          return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
        } catch (error) {
          return refractErrorResponse(error);
        }
      }
      const data = [];
      try {
        for await (const page of client.watchlistPages({ type, anime, signal })) {
          for (const item of page) {
            if (knownReadEntry('watchlist', item) && item.status === 'planned') {
              data.push(item);
            }
          }
        }
      } catch (error) {
        return refractErrorResponse(error);
      }

      const output = { data };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    },
  );
}
