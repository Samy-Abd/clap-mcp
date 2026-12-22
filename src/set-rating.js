import * as z from 'zod/v4';
import { RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

const visibilityDescription = 'Sans ce paramètre, la visibilité est publique à la création et reste inchangée lors d’une modification.';

const inputSchema = z.strictObject({
  target: z.enum(['show', 'movie', 'episode']).describe('Film (movie), série ou anime (show), ou épisode (episode)'),
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe('Identifiant ids.refract du film ou de la série. Pour un épisode, fournir celui de sa série.'),
  value: z.int().min(1).max(10).describe('Note entière de 1 à 10'),
  visibility: z.enum(['public', 'followers', 'private']).optional().describe(visibilityDescription),
  season: z.int().min(0).max(10000).optional()
    .describe('Saison dans la numérotation TMDB. Requise et réservée aux épisodes.'),
  number: z.int().min(1).max(100000).optional()
    .describe('Numéro de l’épisode dans la saison TMDB. Requis et réservé aux épisodes.'),
}).refine(
  ({ target, season }) => target === 'episode' ? season !== undefined : season === undefined,
  { path: ['season'], message: 'La saison est requise et réservée aux épisodes.' },
).refine(
  ({ target, number }) => target === 'episode' ? number !== undefined : number === undefined,
  { path: ['number'], message: 'Le numéro est requis et réservé aux épisodes.' },
);

function matchesRating(data, id, { target, value, season, number }) {
  if (data?.target !== target || data.value !== value) return false;

  const { work, episode } = data;
  if (target !== 'episode') {
    return episode === null && (work === null || (work?.type === target && work.ids?.refract === id));
  }

  return work === null && (episode === null || (
    (episode?.season === null || episode?.season === season)
    && (episode?.number === null || episode?.number === number)
  ));
}

export function registerSetRating(server, client) {
  server.registerTool(
    'set_rating',
    {
      description: `Attribue ou modifie une note de film, série, anime ou épisode dans Refract (scope ratings:write). Aucun visionnage préalable requis. ${visibilityDescription}`,
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, ...rating }, { signal }) => {
      try {
        const data = await client.setRating(id, { ...rating, signal });
        if (!matchesRating(data, id, rating)) {
          throw new RefractError('Réponse de note Refract invalide.', { code: 'INVALID_RESPONSE' });
        }

        const output = { data };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
