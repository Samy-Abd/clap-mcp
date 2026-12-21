import * as z from 'zod/v4';
import { RefractError } from './refract-client.js';

const normalize = (value) =>
  typeof value === 'string'
    ? value.normalize('NFD').replace(/([\p{Script=Latin}])\p{M}+/gu, '$1').toLowerCase().trim()
    : '';

function safeError(error) {
  if (!(error instanceof RefractError)) return { code: 'REFRACT_ERROR' };
  const result = {
    code: error.code ?? 'REFRACT_ERROR',
  };
  if (typeof error?.requestId === 'string') result.request_id = error.requestId;
  if (Number.isFinite(error?.retryAfterSeconds) && error.retryAfterSeconds >= 0) {
    result.retry_after_seconds = error.retryAfterSeconds;
  }
  return result;
}

export function registerSearchLibrary(server, client) {
  server.registerTool(
    'search_library',
    {
      description: 'Recherche un film, une série ou un anime par titre dans la bibliothèque personnelle Refract (scope library:read).',
      inputSchema: z.strictObject({
        query: z.string().trim().min(1).describe('Tout ou partie du titre à rechercher'),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ query }, ctx) => {
      const needle = normalize(query);
      const data = [];
      try {
        for await (const page of client.libraryPages({ signal: ctx.signal })) {
          for (const item of page) {
            if (item?.type !== 'movie' && item?.type !== 'show') continue;
            if (!normalize(item.title).includes(needle) && !normalize(item.original_title).includes(needle)) continue;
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
        const output = safeError(error);
        return { isError: true, structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      }

      const output = { data };
      if (data.length === 0) {
        output.message = 'Aucun titre trouvé dans la bibliothèque. Fournissez un identifiant Refract ou un identifiant externe pris en charge.';
      }
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    },
  );
}
