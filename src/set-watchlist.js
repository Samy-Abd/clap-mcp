import * as z from 'zod/v4';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe('Identifiant ids.refract du film, de la série ou de l’anime'),
  action: z.enum(['add', 'remove']).describe('Action sur la liste à voir'),
  confirm: z.boolean().default(false)
    .describe('Pour remove uniquement. Indiquer true après accord explicite de l’utilisateur sur l’aperçu pour le même identifiant.'),
});

export function registerSetWatchlist(server, client) {
  server.registerTool(
    'set_watchlist',
    {
      description: 'Ajoute une œuvre à la liste à voir Refract ou l’en retire (scope library:write). '
        + 'Pour un retrait, appeler d’abord remove sans confirm pour obtenir un aperçu, le présenter à l’utilisateur et demander son accord explicite. '
        + 'Uniquement après cet accord, rappeler remove avec le même identifiant et confirm: true.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, action, confirm }, { signal }) => {
      try {
        let data;
        if (action === 'add') {
          data = await client.addToWatchlist(id, { signal });
        } else if (confirm === true) {
          await client.removeFromWatchlist(id, { signal });
          data = { id, action, on_watchlist: false };
        } else {
          data = {
            id,
            action,
            confirmation_required: true,
            message: `Retrait de l’œuvre ${id} de la liste à voir. `
              + 'Ce retrait enlève l’entrée de statut planned de la bibliothèque. '
              + 'Refract refuse le retrait si son statut est différent de planned ou si elle a une note, une critique ou un visionnage. '
              + 'Demandez à l’utilisateur de confirmer explicitement ce retrait.',
          };
        }

        const output = { data };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
