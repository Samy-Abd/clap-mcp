import * as z from 'zod/v4';
import { t } from './language.js';
import { CURSOR_FORMAT, PAGE_LIMIT, REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const cursorSchema = z.string().min(1).max(512).regex(CURSOR_FORMAT);

const inputSchema = z.strictObject({
  limit: z.int().min(1).max(10000).optional().describe(t('Page size, 50 by default and capped at 200', 'Taille de page, 50 par défaut et ramenée à 200 au maximum')),
  cursor: cursorSchema.optional().describe(t(
    'Opaque next_cursor from the previous page, to pass unchanged',
    'Curseur opaque next_cursor de la page précédente, à transmettre tel quel',
  )),
});

const timestampSchema = z.iso.datetime().regex(/T\d{2}:\d{2}:\d{2}/);

export const listSchema = z.object({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT),
  name: z.string(),
  description: z.string().nullable(),
  visibility: z.string(),
  is_smart: z.boolean(),
  item_count: z.int(),
  url: z.url({ protocol: /^https$/ }).nullable(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
});

export const listPageSchema = z.object({
  data: z.array(listSchema).max(PAGE_LIMIT),
  next_cursor: cursorSchema.nullable(),
  has_more: z.boolean(),
}).refine(({ next_cursor, has_more }) => has_more === (next_cursor !== null));

export function registerGetLists(server, client) {
  server.registerTool(
    'get_lists',
    {
      description: t(
        'Reads one page of the member’s Refract lists, including smart lists (lists:read scope). Returns the list metadata.',
        'Consulte une page des listes Refract du membre, dont les listes intelligentes (scope lists:read). Renvoie les métadonnées des listes.',
      ),
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ cursor, limit }, { signal }) => {
      try {
        const page = listPageSchema.safeParse(await client.lists({ cursor, limit, signal }));
        if (!page.success) {
          throw new RefractError('Refract returned an invalid lists page.', { code: 'INVALID_RESPONSE' });
        }
        const output = { ...page.data, data: page.data.data.filter(item => knownReadEntry('lists', item)) };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
