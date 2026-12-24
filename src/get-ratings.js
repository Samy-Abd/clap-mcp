import * as z from 'zod/v4';
import { RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const targetSchema = z.enum(['show', 'movie', 'episode']);
const inputSchema = z.strictObject({
  target: targetSchema.optional().describe('Cible des notes, toutes les cibles par défaut'),
});

export function registerGetRatings(server, client) {
  server.registerTool(
    'get_ratings',
    {
      description: 'Consulte les notes personnelles des films, séries, animes et épisodes dans Refract (scope ratings:read).',
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ target }, { signal }) => {
      const data = [];
      try {
        for await (const page of client.ratingsPages({ target, signal })) {
          for (const rating of page) {
            if (!knownReadEntry('ratings', rating)) continue;
            if (target !== undefined && rating.target !== target) continue;
            if (!Number.isInteger(rating.value) || rating.value < 1 || rating.value > 10) {
              throw new RefractError('Valeur de note Refract invalide.', { code: 'INVALID_RESPONSE' });
            }
            data.push(rating);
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
