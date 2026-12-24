import * as z from 'zod/v4';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const normalize = (value) =>
  typeof value === 'string'
    ? value.normalize('NFD').replace(/([\p{Script=Latin}])\p{M}+/gu, '$1').toLowerCase().trim()
    : '';

export function registerSearchLibrary(server, client) {
  server.registerTool(
    'search_library',
    {
      description: 'Recherche un film, une série ou un anime par titre dans la bibliothèque personnelle Refract (scope library:read).',
      inputSchema: z.strictObject({
        query: z.string().trim().min(1).max(512).describe('Tout ou partie du titre à rechercher (512 caractères au maximum)'),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ query }, ctx) => {
      const needle = normalize(query);
      const data = [];
      let truncated = false;
      try {
        pages:
        for await (const page of client.libraryPages({ signal: ctx.signal })) {
          for (const item of page) {
            if (!knownReadEntry('search', item)) continue;
            if (!normalize(item.title).includes(needle) && !normalize(item.original_title).includes(needle)) continue;
            if (data.length === 200) { truncated = true; break pages; }
            data.push({
              ids: {
                refract: item.ids?.refract,
                tmdb: item.ids?.tmdb,
                imdb: item.ids?.imdb,
                tvdb: item.ids?.tvdb,
              },
              type: item.type,
              is_anime: item.is_anime,
              title: item.title,
              original_title: item.original_title,
              year: item.year,
              status: item.status,
            });
          }
        }
      } catch (error) {
        return refractErrorResponse(error);
      }

      const output = { data };
      if (truncated) {
        output.truncated = true;
        output.message = 'La recherche dépasse 200 correspondances. Précisez le titre pour réduire les résultats.';
      } else if (data.length === 0) {
        output.message = 'Aucun titre trouvé dans la bibliothèque. Fournissez un identifiant Refract ou un identifiant externe pris en charge.';
      }
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    },
  );
}
