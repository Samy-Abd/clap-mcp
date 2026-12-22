import * as z from 'zod/v4';
import { RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

const daySchema = z.iso.date();
const calendarFactSchema = z.object({
  local: z.union([daySchema, z.iso.datetime({ offset: true })]),
  tz: z.string().min(1).nullable(),
});

const inputSchema = z.strictObject({
  from: daySchema.optional().describe('Premier jour inclus, au format YYYY-MM-DD'),
  to: daySchema.optional().describe('Dernier jour inclus, au format YYYY-MM-DD'),
}).refine(
  ({ from, to }) => from === undefined || to === undefined || from <= to,
  { path: ['to'], message: 'to doit être postérieur ou égal à from.' },
);

const collections = [
  { name: 'movies', workField: 'movie', workType: 'movie', type: 'movie_play' },
  { name: 'episodes', workField: 'show', workType: 'show', type: 'episode_watch' },
];

function watchedDay(watchedAt) {
  if (watchedAt === null) return null;
  const parsed = calendarFactSchema.safeParse(watchedAt);
  if (!parsed.success) {
    throw new RefractError('Date de visionnage Refract invalide.', { code: 'INVALID_RESPONSE' });
  }
  return parsed.data.local.slice(0, 10);
}

function compareWatchedDays(left, right) {
  if (left.day === right.day) return 0;
  if (left.day === null) return 1;
  if (right.day === null) return -1;
  return left.day > right.day ? -1 : 1;
}

export function registerGetHistory(server, client) {
  server.registerTool(
    'get_history',
    {
      description: 'Consulte l’historique des films, séries et animes Refract, par jour de visionnage décroissant (scope history:read).',
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ from, to }, { signal }) => {
      const history = [];
      try {
        for (const { name, workField, workType, type } of collections) {
          for await (const page of client.historyPages(name, { signal })) {
            for (const item of page) {
              if (item?.[workField]?.type !== workType) continue;
              const day = watchedDay(item.watched_at);
              if (from !== undefined && (day === null || day < from)) continue;
              if (to !== undefined && (day === null || day > to)) continue;
              history.push({ day, entry: { ...item, type } });
            }
          }
        }
      } catch (error) {
        return refractErrorResponse(error);
      }

      history.sort(compareWatchedDays);
      const output = { data: history.map(({ entry }) => entry) };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    },
  );
}
