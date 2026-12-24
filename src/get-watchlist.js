import * as z from 'zod/v4';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const inputSchema = z.strictObject({
  type: z.enum(['movie', 'show']).optional().describe('Films ou séries'),
  anime: z.boolean().optional().describe('true pour les animes, false pour les autres œuvres'),
});

export function registerGetWatchlist(server, client) {
  server.registerTool(
    'get_watchlist',
    {
      description: 'Consulte les films, séries et animes prévus dans la watchlist Refract (scope library:read).',
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ type, anime }, { signal }) => {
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
