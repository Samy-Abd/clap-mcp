import * as z from 'zod/v4';
import { CURSOR_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const targetSchema = z.enum(['show', 'movie', 'episode']);
const inputSchema = z.strictObject({
  limit: z.number().int().min(1).max(200).optional().describe('Active une page ; taille de 1 à 200, 50 par défaut'),
  cursor: z.string().regex(CURSOR_FORMAT).optional().describe('Active une page ; curseur de la page précédente, mêmes filtres'),
  target: targetSchema.optional().describe('Cible des notes, toutes les cibles par défaut'),
});

function appendRatings(data, page, target) {
  for (const rating of page) {
    if (!knownReadEntry('ratings', rating)) continue;
    if (target !== undefined && rating.target !== target) continue;
    if (!Number.isInteger(rating.value) || rating.value < 1 || rating.value > 10) {
      throw new RefractError('Valeur de note Refract invalide.', { code: 'INVALID_RESPONSE' });
    }
    data.push(rating);
  }
}

export function registerGetRatings(server, client) {
  server.registerTool(
    'get_ratings',
    {
      description: 'Consulte les notes personnelles des films, séries, animes et épisodes dans Refract. Gros volumes : limit et cursor (scope ratings:read).',
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ target, limit, cursor }, { signal }) => {
      if (limit !== undefined || cursor !== undefined) {
        try {
          const page = await client.ratingsPage({ target, limit: limit ?? 50, cursor, signal });
          const data = [];
          appendRatings(data, page.data, target);
          const output = { data, next_cursor: page.next_cursor, has_more: page.has_more };
          return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
        } catch (error) {
          return refractErrorResponse(error);
        }
      }
      const data = [];
      try {
        for await (const page of client.ratingsPages({ target, signal })) {
          appendRatings(data, page, target);
        }
      } catch (error) {
        return refractErrorResponse(error);
      }

      const output = { data };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    },
  );
}
