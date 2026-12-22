import * as z from 'zod/v4';
import { CHANGE_CURSOR_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  cursor: z.string().regex(CHANGE_CURSOR_FORMAT).optional().describe('Curseur opaque de head ou de la page précédente (1 à 200 caractères base64url)'),
  limit: z.number().int().min(1).max(10000).optional().describe('Taille de page : 100 par défaut, ramenée à 500 au maximum; exige cursor'),
}).refine(({ cursor, limit }) => cursor !== undefined || limit === undefined, {
  message: 'limit requires cursor', path: ['limit'],
});

const videoTypes = new Set(['library_item', 'episode_watch', 'movie_play', 'show_rewatch', 'rating']);

export function registerGetChanges(server, client) {
  server.registerTool('get_changes', {
    description: 'Lit le curseur courant sans argument, ou une seule page de changements vidéo depuis cursor (library:read; history:read et ratings:read pour les données correspondantes). Conserver next_cursor même si la page est vide.',
    inputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async ({ cursor, limit }, { signal }) => {
    try {
      const output = await client.changes({ cursor, limit, signal });
      if (cursor !== undefined) {
        output.data = output.data.filter((change) => videoTypes.has(change?.type));
      }
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    } catch (error) {
      const response = refractErrorResponse(error);
      if (error instanceof RefractError && error.status === 410 && error.code === 'SYNC_RESET_REQUIRED') {
        response.structuredContent.full_sync_required = true;
        response.content[0].text = JSON.stringify(response.structuredContent);
      }
      return response;
    }
  });
}
