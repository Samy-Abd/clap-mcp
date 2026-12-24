import * as z from 'zod/v4';
import { t } from './language.js';
import { RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

const seriesStatsSchema = z.object({
  titles: z.int(),
  episodes_watched: z.int(),
});

export const statsSchema = z.object({
  watch_time: z.object({
    total_minutes: z.int(),
    shows_minutes: z.int(),
    anime_minutes: z.int(),
    movies_minutes: z.int(),
  }),
  shows: seriesStatsSchema,
  anime: seriesStatsSchema,
  movies: z.object({ watched: z.int() }),
  streak: z.object({
    current_days: z.int(),
    longest_days: z.int(),
    active_today: z.boolean(),
  }),
  computed_at: z.iso.datetime().nullable(),
  refreshing: z.boolean(),
});

export function registerGetStats(server, client) {
  server.registerTool(
    'get_stats',
    {
      description: t('Reads the profile’s Refract statistics for movies, shows and anime (scope history:read).', 'Consulte les statistiques Refract du profil pour les films, séries et animes (scope history:read).'),
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (_args, { signal }) => {
      try {
        const stats = statsSchema.safeParse(await client.stats({ signal }));
        if (!stats.success) {
          throw new RefractError('Refract returned an invalid stats response.', { code: 'INVALID_RESPONSE' });
        }
        const output = { data: stats.data };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
