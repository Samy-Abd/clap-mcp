import * as z from 'zod/v4';
import { REFRACT_ID_FORMAT } from './refract-client.js';
import { createPendingConfirmations } from './pending-confirmations.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  type: z.enum(['movie_play', 'episode_watch']),
  play_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).optional()
    .describe('Identifiant de séance renvoyé par get_history pour movie_play.'),
  show_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).optional()
    .describe('Identifiant ids.refract de la série pour episode_watch.'),
  season: z.int().min(0).max(10000).optional().describe('Saison TMDB pour episode_watch.'),
  number: z.int().min(1).max(100000).optional().describe('Numéro TMDB dans la saison pour episode_watch.'),
  confirm: z.boolean().default(false),
  confirmation_id: z.string().max(64).optional(),
}).refine(({ type, play_id, show_id, season, number }) => type === 'movie_play'
  ? play_id !== undefined && show_id === undefined && season === undefined && number === undefined
  : play_id === undefined && show_id !== undefined && season !== undefined && number !== undefined,
  { message: 'Fournissez uniquement les paramètres correspondant au type de visionnage.' },
);

function result(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

export function createRemoveWatchRegistration(client) {
  const pending = createPendingConfirmations();
  return (server) => server.registerTool('remove_watch', {
    description: 'Supprime une séance de film ou marque un épisode non vu (scope history:write). Demandez un aperçu, présentez ses effets, puis obtenez une confirmation explicite avant de rappeler avec confirm et confirmation_id.',
    inputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, async ({ type, play_id, show_id, season, number, confirm, confirmation_id }, { signal }) => {
    const target = type === 'movie_play' ? { type, play_id } : { type, show_id, season, number };
    const key = JSON.stringify(target);
    if (!confirm) {
      const message = type === 'movie_play'
        ? `Suppression de la séance de film ${play_id}. Si elle correspond au premier visionnage, `
          + 'Refract exige de retirer tous les revisionnages d’abord. Après suppression du premier visionnage, le film revient à la liste à voir.'
        : `L’épisode ${number} de la saison TMDB ${season} de la série ${show_id} sera marqué non vu.`;
      return result({
        data: {
          ...target,
          confirmation_required: true,
          confirmation_id: pending.issue(key),
          message: `${message} Demandez une confirmation explicite.`,
        },
      });
    }
    if (!pending.consume(confirmation_id, key)) {
      return {
        isError: true,
        ...result({ code: 'INVALID_CONFIRMATION', message: 'Demandez un nouvel aperçu et une confirmation explicite.' }),
      };
    }
    try {
      if (type === 'movie_play') await client.removeMovieWatch(play_id, { signal });
      else await client.removeEpisodeWatch(show_id, season, number, { signal });
      return result({ data: { ...target, removed: true } });
    } catch (error) {
      return refractErrorResponse(error);
    }
  });
}
