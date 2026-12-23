import * as z from 'zod/v4';
import { REFRACT_ID_FORMAT } from './refract-client.js';
import { createPendingConfirmations } from './pending-confirmations.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe('Identifiant de liste renvoyé par get_lists.'),
  confirm: z.boolean().default(false),
  confirmation_id: z.string().max(64).optional().describe('Identifiant reçu dans l’aperçu, requis pour confirmer.'),
});

function result(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

export function createDeleteListRegistration(client) {
  const pending = createPendingConfirmations();
  return (server) => server.registerTool('delete_list', {
    description: 'Supprime une liste et toutes ses entrées (scope lists:write). Présentez l’aperçu et demandez un accord explicite avant de rappeler avec confirm et confirmation_id.',
    inputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, async ({ id, confirm, confirmation_id }, { signal }) => {
    const resource = { id };
    const key = JSON.stringify(resource);
    if (!confirm) {
      const message = `La liste ${id} et toutes ses entrées seront supprimées. Demandez une confirmation explicite.`;
      return result({ data: { id, confirmation_required: true, confirmation_id: pending.issue(id), message } });
    }
    if (!pending.consume(confirmation_id, id)) {
      return {
        isError: true,
        ...result({ code: 'INVALID_CONFIRMATION', message: 'Demandez un nouvel aperçu et une confirmation explicite.' }),
      };
    }
    try {
      await client.deleteList(id, { signal });
      return result({ data: { id, deleted: true } });
    } catch (error) {
      return refractErrorResponse(error);
    }
  });
}
