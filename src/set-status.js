import * as z from 'zod/v4';
import { LIBRARY_STATUSES } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe('Identifiant ids.refract du film, de la série ou de l’anime'),
  status: z.enum(LIBRARY_STATUSES).describe('Statut à appliquer. Le statut up_to_date est réservé aux séries.'),
});

export function registerSetStatus(server, client) {
  server.registerTool(
    'set_status',
    {
      description: 'Ajoute une œuvre à la bibliothèque Refract ou modifie son statut (scope library:write). Le statut planned place l’œuvre dans la liste à voir. Le statut completed peut enregistrer le premier visionnage d’un film.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, status }, { signal }) => {
      try {
        const data = await client.setStatus(id, { status, signal });
        const output = { data };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
