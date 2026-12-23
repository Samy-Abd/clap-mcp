import * as z from 'zod/v4';
import { listItemSchema } from './get-list-items.js';
import { createPendingConfirmations } from './pending-confirmations.js';
import { REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe('Identifiant de la liste, renvoyé par get_lists'),
  item_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe('Identifiant ids.refract de l’œuvre'),
  action: z.enum(['add', 'remove']),
  confirm: z.boolean().default(false),
  confirmation_id: z.string().max(64).optional(),
}).refine(({ action, confirm, confirmation_id }) => action !== 'add' || (!confirm && confirmation_id === undefined), {
  message: 'La confirmation ne concerne que le retrait.',
});

function result(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

export function createModifyListItemsRegistration(client) {
  const pending = createPendingConfirmations();
  return function registerModifyListItems(server) {
    server.registerTool('modify_list_items', {
      description: 'Ajoute une œuvre à une liste ou la retire (scope lists:write). Pour un retrait, présentez l’aperçu à l’utilisateur puis obtenez son accord explicite avant de confirmer avec son confirmation_id.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    }, async ({ id, item_id: itemId, action, confirm, confirmation_id: confirmationId }, { signal }) => {
      const target = `${id}:${itemId}`;
      if (action === 'remove' && !confirm) {
        return result({
          data: {
            id,
            item_id: itemId,
            confirmation_required: true,
            confirmation_id: pending.issue(target),
            message: `Le retrait supprime l’entrée de l’œuvre ${itemId} et sa position dans la liste ${id}. `
              + 'Présentez cet aperçu à l’utilisateur et obtenez son accord explicite.',
          },
        });
      }
      if (action === 'remove' && !pending.consume(confirmationId, target)) {
        return {
          isError: true,
          ...result({
            code: 'INVALID_CONFIRMATION',
            message: 'Confirmation absente, invalide ou expirée. Demandez un nouvel aperçu.',
          }),
        };
      }
      try {
        const response = await client.modifyListItem(id, itemId, action, { signal });
        if (action === 'remove') return result({ data: { id, item_id: itemId, in_list: false } });
        const item = listItemSchema.safeParse(response);
        if (!item.success || item.data.ids.refract !== itemId) {
          throw new RefractError('Refract returned an invalid list item.', { code: 'INVALID_RESPONSE' });
        }
        return result({ data: item.data });
      } catch (error) {
        return refractErrorResponse(error);
      }
    });
  };
}
