import * as z from 'zod/v4';
import { IDEMPOTENCY_KEY_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  type: z.enum(['movie', 'episode']).describe('Film (movie) ou épisode de série ou d’anime (episode)'),
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe('Identifiant ids.refract du film ou de la série qui contient l’épisode'),
  watched_at: z.iso.datetime({ offset: true }).max(40).optional()
    .describe('Date de visionnage RFC 3339 avec secondes et fuseau (Z ou ±HH:MM). Par défaut, Refract utilise l’heure actuelle.'),
  season: z.int().min(0).max(10000).optional()
    .describe('Saison dans la numérotation TMDB. Requise pour un épisode et interdite pour un film.'),
  number: z.int().min(1).max(100000).optional()
    .describe('Numéro de l’épisode dans la saison TMDB. Requis pour un épisode et interdit pour un film.'),
  idempotency_key: z.string().regex(IDEMPOTENCY_KEY_FORMAT).optional()
    .describe('UUID réservé aux films. Une clé unique est générée par défaut. Réutiliser la même clé uniquement pour rejouer une requête identique.'),
}).refine(
  ({ type, season }) => type === 'episode' ? season !== undefined : season === undefined,
  { path: ['season'], message: 'La saison est requise pour un épisode et interdite pour un film.' },
).refine(
  ({ type, number }) => type === 'episode' ? number !== undefined : number === undefined,
  { path: ['number'], message: 'Le numéro est requis pour un épisode et interdit pour un film.' },
).refine(
  ({ type, idempotency_key }) => type === 'movie' || idempotency_key === undefined,
  { path: ['idempotency_key'], message: 'La clé d’idempotence est réservée aux films.' },
);

const movieResults = new Set(['watched', 'rewatched', 'duplicate']);

function validMovieResult(data, id) {
  return movieResults.has(data?.result) && (data.play === null || (
    typeof data.play?.id === 'string' && data.play.id.length > 0
    && data.play.movie?.type === 'movie' && data.play.movie.ids?.refract === id
  ));
}

export function registerLogWatch(server, client) {
  server.registerTool(
    'log_watch',
    {
      description: 'Enregistre un visionnage ou revisionnage de film, ou marque un épisode vu (scope history:write). Marquer un épisode vu peut ajouter sa série à la bibliothèque et conserve la date si l’épisode était déjà vu.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ type, id, season, number, watched_at: watchedAt, idempotency_key: idempotencyKey }, { signal }) => {
      try {
        const data = type === 'movie'
          ? await client.logMovieWatch(id, { watchedAt, idempotencyKey, signal, validate: data => validMovieResult(data, id) })
          : await client.logEpisodeWatch(id, season, number, { watchedAt, signal });
        const valid = type === 'movie'
          ? validMovieResult(data, id)
          : data?.show?.type === 'show' && data.show.ids?.refract === id
            && data.episode?.season === season && data.episode?.number === number;
        if (!valid) {
          throw new RefractError('Refract returned an invalid history response.', { code: 'INVALID_RESPONSE' });
        }
        const output = { data };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
