import * as z from 'zod/v4';
import { t } from './language.js';
import { CURSOR_FORMAT, PAGE_LIMIT, REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

const cursorSchema = z.string().min(1).max(512).regex(CURSOR_FORMAT);

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe(t('List id returned by get_lists', 'Identifiant id de la liste renvoyé par get_lists')),
  limit: z.int().min(1).max(10000).optional().describe(t('Page size, 50 by default and capped at 200', 'Taille de page, 50 par défaut et ramenée à 200 au maximum')),
  cursor: cursorSchema.optional().describe(t(
    'Opaque next_cursor from the previous page of the same list',
    'Curseur opaque next_cursor de la page précédente de la même liste',
  )),
});

export const listItemSchema = z.object({
  type: z.enum(['show', 'movie']),
  is_anime: z.boolean(),
  ids: z.object({
    refract: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT),
    tmdb: z.int().nullable(),
    imdb: z.string().nullable(),
    tvdb: z.int().nullable(),
  }),
  title: z.string().nullable(),
  original_title: z.string().nullable(),
  year: z.int().nullable(),
  position: z.int(),
  note: z.string().nullable(),
  added_at: z.iso.datetime().regex(/T\d{2}:\d{2}:\d{2}/),
});

export const listItemPageSchema = z.object({
  data: z.array(z.looseObject({ type: z.string().min(1) }))
    .max(PAGE_LIMIT)
    .transform((items) => items.filter(({ type }) => type === 'show' || type === 'movie'))
    .pipe(z.array(listItemSchema)),
  next_cursor: cursorSchema.nullable(),
  has_more: z.boolean(),
}).refine(({ next_cursor, has_more }) => has_more === (next_cursor !== null));

export function registerGetListItems(server, client) {
  server.registerTool(
    'get_list_items',
    {
      description: t(
        'Reads one page of the movies, shows, and anime in a Refract list, in list order (lists:read scope). Smart lists return SMART_LIST_UNSUPPORTED.',
        'Consulte une page des films, séries et animes d’une liste Refract dans son ordre (scope lists:read). Les listes intelligentes renvoient SMART_LIST_UNSUPPORTED.',
      ),
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, cursor, limit }, { signal }) => {
      try {
        const page = listItemPageSchema.safeParse(await client.listItems(id, { cursor, limit, signal }));
        if (!page.success) {
          throw new RefractError('Refract returned an invalid list items page.', { code: 'INVALID_RESPONSE' });
        }
        const output = page.data;
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
