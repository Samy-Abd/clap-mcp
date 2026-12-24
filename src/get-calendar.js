import * as z from 'zod/v4';
import { daySchema } from './history-dates.js';
import { t } from './language.js';
import { RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const inputSchema = z.strictObject({
  start: daySchema.optional().describe(t(
    'First day (YYYY-MM-DD), today in the member’s time zone by default',
    'Premier jour (YYYY-MM-DD), aujourd’hui dans le fuseau du membre par défaut',
  )),
  days: z.int().min(1).max(31).optional().describe(t('Number of days covered, 7 by default', 'Nombre de jours couverts, 7 par défaut')),
});

const showSchema = z.object({
  type: z.literal('show'),
  is_anime: z.boolean(),
  ids: z.object({
    refract: z.string(),
    tmdb: z.int().nullable(),
    imdb: z.string().nullable(),
    tvdb: z.int().nullable(),
  }),
  title: z.string().nullable(),
  original_title: z.string().nullable(),
  year: z.int().nullable(),
});

const airTimeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('instant'), at: z.iso.datetime() }),
  z.object({ kind: z.literal('local_clock'), time: z.string().regex(/^\d{2}:\d{2}$/) }),
]);

export const calendarEntrySchema = z.object({
  show: showSchema,
  episode: z.object({ season: z.int(), number: z.int() }),
  episode_tmdb_id: z.int().nullable(),
  name: z.string().nullable(),
  air_date: daySchema,
  air_time: airTimeSchema.nullable(),
  is_season_premiere: z.boolean(),
  is_season_finale: z.boolean(),
  is_mid_season_finale: z.boolean(),
  watched: z.boolean(),
});

const calendarSchema = z.object({
  start: daySchema,
  end: daySchema,
  timezone: z.string().min(1),
  data: z.array(z.looseObject({ show: z.looseObject({ type: z.string().min(1) }) }))
    .max(5000)
    .transform((entries) => entries.filter(entry => entry.show.type === 'show' && knownReadEntry('calendar', entry)))
    .pipe(z.array(calendarEntrySchema)),
});

export function registerGetCalendar(server, client) {
  server.registerTool(
    'get_calendar',
    {
      description: t(
        'Reads the episode calendar for shows and anime in Refract (library:read scope).',
        'Consulte le calendrier des épisodes de séries et animes dans Refract (scope library:read).',
      ),
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ start, days }, { signal }) => {
      try {
        const calendar = calendarSchema.safeParse(await client.calendar({ start, days, signal }));
        if (!calendar.success) {
          throw new RefractError('Refract returned an invalid calendar response.', { code: 'INVALID_RESPONSE' });
        }
        const output = calendar.data;
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
