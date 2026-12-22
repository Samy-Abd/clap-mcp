import * as z from 'zod/v4';
import { refractErrorResponse } from './tool-response.js';

const titleCollator = new Intl.Collator('fr', { sensitivity: 'base' });

function timestampSortKey(timestamp) {
  // The API returns UTC timestamps with optional fractional seconds of arbitrary precision.
  const [seconds, fraction = ''] = timestamp.slice(0, -1).split('.');
  return `${seconds}.${fraction.replace(/0+$/, '')}`;
}

function compareTimestamps(left, right) {
  const a = timestampSortKey(left);
  const b = timestampSortKey(right);
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

const comparators = {
  title: titleCollator.compare,
  year: (left, right) => left - right,
  added_at: compareTimestamps,
  updated_at: compareTimestamps,
};

const inputSchema = z.strictObject({
  type: z.enum(['movie', 'show']).optional().describe('Films ou séries'),
  status: z.enum(['in_progress', 'up_to_date', 'completed', 'planned', 'on_hold', 'dropped'])
    .optional().describe('Statut de la bibliothèque'),
  anime: z.boolean().optional().describe('Inclure uniquement les animes avec true, les exclure avec false'),
  revisiting: z.boolean().optional().describe('Filtre Refract sur les revisionnages. true garde ceux en cours'),
  sort_by: z.enum(['title', 'year', 'added_at', 'updated_at']).optional().describe('Champ de tri. Par défaut, ordre Refract'),
  sort_order: z.enum(['asc', 'desc']).optional().describe('Sens du tri. Requiert sort_by, asc par défaut'),
}).refine(
  ({ sort_by, sort_order }) => sort_order === undefined || sort_by !== undefined,
  { path: ['sort_order'], message: 'sort_order requiert sort_by.' },
);

function sortLibrary(data, field, order) {
  const compare = comparators[field];
  const direction = order === 'desc' ? -1 : 1;
  data.sort((left, right) => {
    const a = left[field];
    const b = right[field];
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return direction * compare(a, b);
  });
}

export function registerGetLibrary(server, client) {
  server.registerTool(
    'get_library',
    {
      description: 'Consulte, filtre et trie les films, séries et animes de la bibliothèque personnelle Refract (scope library:read).',
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ type, status, anime, revisiting, sort_by, sort_order }, { signal }) => {
      const data = [];
      try {
        for await (const page of client.libraryPages({ type, status, anime, revisiting, signal })) {
          for (const item of page) {
            if (item?.type === 'movie' || item?.type === 'show') data.push(item);
          }
        }
      } catch (error) {
        return refractErrorResponse(error);
      }

      if (sort_by !== undefined) sortLibrary(data, sort_by, sort_order);
      const output = { data };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    },
  );
}
