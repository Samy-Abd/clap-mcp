import * as z from 'zod/v4';
import { t } from './language.js';
import { CURSOR_FORMAT } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const inputSchema = z.strictObject({
  limit: z.number().int().min(1).max(50).optional().describe(t('Turns on paging; page size from 1 to 50, 20 by default', 'Active une page ; taille de 1 à 50, 20 par défaut')),
  cursor: z.string().regex(CURSOR_FORMAT).optional().describe(t('Turns on paging; cursor from the previous page, same filters', 'Active une page ; curseur de la page précédente, mêmes filtres')),
});

export function registerGetUpNext(server, client) {
  server.registerTool(
    'get_up_next',
    {
      description: t('Reads the next episodes of shows and anime in Refract. Large volumes: limit and cursor (scope history:read).', 'Consulte les prochains épisodes des séries et animes dans Refract. Gros volumes : limit et cursor (scope history:read).'),
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ limit, cursor }, { signal }) => {
      if (limit !== undefined || cursor !== undefined) {
        try {
          const page = await client.upNextPage({ limit: limit ?? 20, cursor, signal });
          const data = [];
          for (const item of page.data) {
            if (knownReadEntry('up_next', item) && item?.show?.type === 'show') data.push(item);
          }
          const output = { data, next_cursor: page.next_cursor, has_more: page.has_more };
          return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
        } catch (error) {
          return refractErrorResponse(error);
        }
      }
      const data = [];
      try {
        for await (const page of client.upNextPages({ signal })) {
          for (const item of page) {
            if (knownReadEntry('up_next', item) && item?.show?.type === 'show') data.push(item);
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
