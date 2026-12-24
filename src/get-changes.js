import * as z from 'zod/v4';
import { t } from './language.js';
import { CHANGE_CURSOR_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const inputSchema = z.strictObject({
  cursor: z.string().regex(CHANGE_CURSOR_FORMAT).optional().describe(t(
    'Opaque cursor from head or from the previous page (1 to 200 base64url characters)',
    'Curseur opaque de head ou de la page précédente (1 à 200 caractères base64url)',
  )),
  limit: z.number().int().min(1).max(10000).optional().describe(t(
    'Page size: 100 by default, capped at 500; requires cursor',
    'Taille de page : 100 par défaut, ramenée à 500 au maximum; exige cursor',
  )),
}).refine(({ cursor, limit }) => cursor !== undefined || limit === undefined, {
  message: 'limit requires cursor', path: ['limit'],
});

export function registerGetChanges(server, client) {
  server.registerTool('get_changes', {
    description: t(
      'Reads the current cursor when called without arguments, or a single page of video changes since cursor (library:read; history:read and ratings:read for the corresponding data). Keep next_cursor even if the page is empty.',
      'Lit le curseur courant sans argument, ou une seule page de changements vidéo depuis cursor (library:read; history:read et ratings:read pour les données correspondantes). Conserver next_cursor même si la page est vide.',
    ),
    inputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async ({ cursor, limit }, { signal }) => {
    try {
      const output = await client.changes({ cursor, limit, signal });
      if (cursor !== undefined) {
        output.data = output.data.filter((change) => knownReadEntry('changes', change));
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
