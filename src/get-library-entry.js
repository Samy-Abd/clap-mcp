import * as z from 'zod/v4';
import { t } from './language.js';
import { refractErrorResponse } from './tool-response.js';
import { compatibleLibraryDetail } from './read-compatibility.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe(t('ids.refract ID of the movie, show or anime', 'Identifiant ids.refract du film, de la série ou de l’anime')),
});

export function registerGetLibraryEntry(server, client) {
  server.registerTool(
    'get_library_entry',
    {
      description: t('Reads the status, progress and personal rating of a title in the Refract library (scopes library:read and ratings:read).', 'Consulte le statut, la progression et la note personnelle d’une œuvre de la bibliothèque Refract (scopes library:read et ratings:read).'),
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ id }, { signal }) => {
      try {
        const entry = await client.libraryEntry(id, { signal });
        const rating = await client.ratingForWork(id, entry.type, { signal });
        const output = { data: { ...compatibleLibraryDetail(entry), rating } };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
