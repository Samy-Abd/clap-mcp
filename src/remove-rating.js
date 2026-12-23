import * as z from 'zod/v4';
import { REFRACT_ID_FORMAT } from './refract-client.js';
import { createPendingConfirmations } from './pending-confirmations.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  target: z.enum(['movie', 'show', 'episode']),
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT),
  season: z.int().min(0).max(10000).optional(),
  number: z.int().min(1).max(100000).optional(),
  confirm: z.boolean().default(false),
  confirmation_id: z.string().max(64).optional(),
}).refine(({ target, season, number }) => target === 'episode'
  ? season !== undefined && number !== undefined
  : season === undefined && number === undefined,
  { message: 'La saison et le numéro TMDB sont requis et réservés aux épisodes.' });

function result(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

export function createRemoveRatingRegistration(client) {
  const pending = createPendingConfirmations();
  return (server) => server.registerTool('remove_rating', {
    description: 'Supprime une note (scope ratings:write). Demandez un aperçu et une confirmation explicite avant de rappeler avec confirm et confirmation_id. La critique de film ou série est conservée.',
    inputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, async ({ target, id, season, number, confirm, confirmation_id }, { signal }) => {
    const resource = target === 'episode' ? { target, id, season, number } : { target, id };
    const key = JSON.stringify(resource);
    if (!confirm) {
      const message = target === 'episode'
        ? `La note de l’épisode ${number} de la saison TMDB ${season} de la série ${id} sera supprimée. Demandez une confirmation explicite.`
        : `La note ${target === 'movie' ? 'du film' : 'de la série'} ${id} sera supprimée. La critique est conservée. Demandez une confirmation explicite.`;
      return result({ data: { ...resource, confirmation_required: true, confirmation_id: pending.issue(key), message } });
    }
    if (!pending.consume(confirmation_id, key)) {
      return {
        isError: true,
        ...result({ code: 'INVALID_CONFIRMATION', message: 'Demandez un nouvel aperçu et une confirmation explicite.' }),
      };
    }
    try {
      await client.removeRating(id, { target, season, number, signal });
      return result({ data: { ...resource, removed: true } });
    } catch (error) {
      return refractErrorResponse(error);
    }
  });
}
