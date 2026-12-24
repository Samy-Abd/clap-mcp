import * as z from 'zod/v4';
import { daySchema, watchedDay } from './history-dates.js';
import { t } from './language.js';
import { RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const inputSchema = z.strictObject({
  from: daySchema.optional().describe(t('First day included, in YYYY-MM-DD format', 'Premier jour inclus, au format YYYY-MM-DD')),
  to: daySchema.optional().describe(t('Last day included, in YYYY-MM-DD format', 'Dernier jour inclus, au format YYYY-MM-DD')),
  group_by: z.enum(['day', 'month', 'year']).default('month').describe(t('Grouping by day, month, or year', 'Regroupement par jour, mois ou année')),
  media_type: z.enum(['movie', 'show', 'anime']).optional().describe(t('Media category', 'Catégorie de média')),
}).refine(({ from, to }) => from === undefined || to === undefined || from <= to, {
  path: ['to'], message: t('to must be on or after from.', 'to doit être postérieur ou égal à from.'),
});
const counts = () => ({
  movie_first_watches: 0,
  movie_rewatches: 0,
  episode_first_watches: 0,
});
const workSchema = z.object({ type: z.string(), is_anime: z.boolean() });
const periodLengths = { day: 10, month: 7, year: 4 };

function counterFor(collection, item) {
  if (collection === 'episodes') return 'episode_first_watches';
  if (item.kind === 'first_watch') return 'movie_first_watches';
  if (item.kind === 'rewatch') return 'movie_rewatches';
  throw new RefractError('Invalid Refract watch.', { code: 'INVALID_RESPONSE' });
}

export function registerGetAnalytics(server, client) {
  server.registerTool('get_analytics', {
    description: t(
      'Computes watch analytics by period (history:read scope).',
      'Calcule des analyses de visionnage par période (scope history:read).',
    ),
    inputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async ({ from, to, group_by, media_type }, { signal }) => {
    const totals = counts();
    const undated = counts();
    const periods = new Map();
    try {
      for (const collection of ['movies', 'episodes']) {
        if (media_type === 'movie' && collection === 'episodes') continue;
        if (media_type === 'show' && collection === 'movies') continue;
        for await (const page of client.historyPages(collection, { signal })) {
          for (const item of page) {
            if (!knownReadEntry(collection, item)) continue;
            const work = workSchema.safeParse(collection === 'movies' ? item?.movie : item?.show);
            if (!work.success) throw new RefractError('Invalid Refract title.', { code: 'INVALID_RESPONSE' });
            if (work.data.type !== (collection === 'movies' ? 'movie' : 'show')) continue;
            const category = work.data.is_anime ? 'anime' : work.data.type;
            if (media_type && category !== media_type) continue;
            const counter = counterFor(collection, item);
            const day = watchedDay(item.watched_at);
            if (day === null && (from || to)) continue;
            if (day !== null && ((from && day < from) || (to && day > to))) continue;
            totals[counter] += 1;
            if (day === null) {
              undated[counter] += 1;
            } else {
              const period = day.slice(0, periodLengths[group_by]);
              if (!periods.has(period)) periods.set(period, counts());
              periods.get(period)[counter] += 1;
            }
          }
        }
      }
    } catch (error) {
      return refractErrorResponse(error);
    }
    const data = {
      group_by,
      totals,
      periods: [...periods]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([period, values]) => ({ period, ...values })),
      undated,
    };
    const output = { data };
    return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
  });
}
