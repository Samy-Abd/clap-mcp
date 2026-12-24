import * as z from 'zod/v4';
import { t } from './language.js';
import { refractErrorResponse } from './tool-response.js';
import { knownReadEntry } from './read-compatibility.js';

const normalize = (value) =>
  typeof value === 'string'
    ? value.normalize('NFD').replace(/([\p{Script=Latin}])\p{M}+/gu, '$1').toLowerCase().trim()
    : '';

const searchInput = z.strictObject({
  query: z.string().min(1).max(512).refine((value) => value.trim().length > 0, t('The title cannot be empty.', 'Le titre ne peut pas être vide.'))
    .describe(t('All or part of the title to search for (512 characters at most)', 'Tout ou partie du titre à rechercher (512 caractères au maximum)')).optional(),
  id_type: z.enum(['tmdb', 'imdb', 'tvdb']).describe(t('Provider of the external ID', 'Fournisseur de l’identifiant externe')).optional(),
  id: z.string().min(1).max(36).regex(/^[A-Za-z0-9-]+$/).describe(t('TMDB, IMDb or TheTVDB ID', 'Identifiant TMDB, IMDb ou TheTVDB')).optional(),
  type: z.enum(['movie', 'show']).describe(t('Type of the title the ID refers to', 'Type de l’œuvre nommée par l’identifiant')).optional(),
}).superRefine(({ query, id_type, id, type }, ctx) => {
  if (query !== undefined) {
    if (id_type !== undefined || id !== undefined || type !== undefined) ctx.addIssue({ code: 'custom', message: t('query cannot be combined with the external ID parameters.', 'query ne peut pas être combiné avec les paramètres externes.') });
    return;
  }
  if (id_type === undefined || id === undefined || type === undefined) {
    ctx.addIssue({ code: 'custom', message: t('Provide query, or id_type, id and type together.', 'Fournissez query ou le groupe id_type, id et type.') });
    return;
  }
  if ((id_type === 'tvdb' && type !== 'show') || ((id_type === 'tmdb' || id_type === 'tvdb') && !/^\d+$/.test(id))
      || (id_type === 'imdb' && !/^tt\d+$/.test(id))) {
    ctx.addIssue({ code: 'custom', message: t('The ID does not match the provider or the title type.', 'Identifiant incompatible avec le fournisseur ou le type d’œuvre.') });
  }
});

export function registerSearchLibrary(server, client) {
  server.registerTool(
    'search_library',
    {
      description: t('Searches the personal library for a movie, show or anime by title, or resolves an external ID with Refract (scope library:read). Resolving an ID can add a missing title to the Refract catalog.', 'Recherche un film, une série ou un anime par titre dans la bibliothèque personnelle, ou résout un identifiant externe avec Refract (scope library:read). La résolution d’un identifiant peut ajouter une œuvre absente au catalogue Refract.'),
      inputSchema: searchInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args, ctx) => {
      if (args.id_type !== undefined) {
        try {
          const matches = await client.searchByExternalId(args.id_type, args.id, args.type, { signal: ctx.signal });
          const data = matches.filter((item) => item?.type === 'movie' || item?.type === 'show').filter((item) => knownReadEntry('search', item));
          const output = data.length ? { data } : { data: [], message: t('No title found for this external ID.', 'Aucun titre trouvé pour cet identifiant externe.') };
          return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
        } catch (error) {
          return refractErrorResponse(error);
        }
      }
      const { query } = args;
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
        output.message = t('The search has more than 200 matches. Use a more precise title to narrow the results.', 'La recherche dépasse 200 correspondances. Précisez le titre pour réduire les résultats.');
      } else if (data.length === 0) {
        output.message = t('No title found in the library. Search again with id_type, id and type to resolve an external ID, or use ids.refract with set_watchlist or set_status if you already know it.', 'Aucun titre trouvé dans la bibliothèque. Relancez avec id_type, id et type pour résoudre un identifiant externe, ou utilisez ids.refract avec set_watchlist ou set_status si vous le connaissez déjà.');
      }
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    },
  );
}
