import * as z from 'zod/v4';
import { REFRACT_ID_FORMAT } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe('Identifiant de liste renvoyé par get_lists.'),
  ids: z.array(z.string().min(1).max(64).regex(REFRACT_ID_FORMAT)).min(1).max(20000)
    .refine(ids => new Set(ids).size === ids.length, 'Les identifiants doivent être uniques.')
    .describe('Tous les ids.refract des films, séries et animes de get_list_items, une fois chacun, dans le nouvel ordre.'),
});

export function registerReorderList(server, client) {
  server.registerTool('reorder_list', {
    description: 'Réordonne une liste personnalisée (lists:write). Fournir tous les titres de get_list_items après pagination complète. Les titres non exposés par cette route gardent leur ordre relatif après les autres.',
    inputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async ({ id, ids }, { signal }) => {
    try {
      await client.reorderList(id, ids, { signal });
      const output = { data: { id, ids } };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    } catch (error) {
      return refractErrorResponse(error);
    }
  });
}
