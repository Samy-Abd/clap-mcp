import { randomUUID } from 'node:crypto';
import * as z from 'zod/v4';
import { refractErrorResponse } from './tool-response.js';

const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_CONFIRMATIONS = 256;

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe('Identifiant ids.refract du film, de la série ou de l’anime'),
  confirm: z.boolean().default(false)
    .describe('Indiquer true uniquement après accord explicite de l’utilisateur sur l’aperçu.'),
  confirmation_id: z.string().max(64).optional()
    .describe('Identifiant de confirmation renvoyé par l’aperçu pour la même œuvre.'),
});

function toolResult(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

export function createRemoveFromLibraryRegistration(client) {
  const pendingConfirmations = new Map();

  function preview(id) {
    if (pendingConfirmations.size >= MAX_PENDING_CONFIRMATIONS) {
      pendingConfirmations.delete(pendingConfirmations.keys().next().value);
    }

    const confirmationId = randomUUID();
    pendingConfirmations.set(confirmationId, { id, expiresAt: Date.now() + CONFIRMATION_TTL_MS });
    return toolResult({
      data: {
        id,
        confirmation_required: true,
        confirmation_id: confirmationId,
        message: `Retrait de l’œuvre Refract ${id} de la bibliothèque. `
          + 'Ce retrait efface de façon irréversible son statut, les visionnages (y compris les épisodes et séances), la note et la critique associée. '
          + 'Présentez ces effets à l’utilisateur et demandez-lui de confirmer explicitement le retrait de cette œuvre.',
      },
    });
  }

  return function registerRemoveFromLibrary(server) {
    server.registerTool(
      'remove_from_library',
      {
        description: 'Retire définitivement une œuvre de la bibliothèque Refract et efface les données enregistrées à son sujet '
          + '(scopes library:write, history:write et ratings:write). '
          + 'Appelez d’abord l’outil avec id pour obtenir un aperçu et présentez-le à l’utilisateur. '
          + 'Après son accord explicite, rappelez l’outil avec le même id, confirm: true et le confirmation_id de l’aperçu.',
        inputSchema,
        // A confirmed call consumes its preview. Replaying it requires a new preview and confirmation.
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      },
      async ({ id, confirm, confirmation_id: confirmationId }, { signal }) => {
        if (!confirm) return preview(id);

        const pending = pendingConfirmations.get(confirmationId);
        if (!pending || pending.id !== id || pending.expiresAt <= Date.now()) {
          return {
            isError: true,
            ...toolResult({
              code: 'INVALID_CONFIRMATION',
              message: 'La confirmation est absente, invalide ou expirée. Demandez un nouvel aperçu et faites confirmer le retrait par l’utilisateur.',
            }),
          };
        }

        pendingConfirmations.delete(confirmationId);
        try {
          await client.removeFromLibrary(id, { signal });
          return toolResult({ data: { id, in_library: false } });
        } catch (error) {
          return refractErrorResponse(error);
        }
      },
    );
  };
}
