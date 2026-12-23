import * as z from 'zod/v4';
import { listSchema } from './get-lists.js';
import { IDEMPOTENCY_KEY_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

// JSON Schema counts Unicode code points; JavaScript string.length counts UTF-16 units.
function textSchema(minLength, maxLength) {
  return z.string().refine((value) => {
    const length = [...value].length;
    return length >= minLength && length <= maxLength;
  }, `La longueur doit être comprise entre ${minLength} et ${maxLength} caractères.`)
    .meta({ minLength, maxLength });
}

const inputSchema = z.strictObject({
  name: textSchema(1, 200).describe('Nom de la liste, de 1 à 200 caractères, unique parmi vos listes.'),
  description: textSchema(0, 2000).nullable().optional()
    .describe('Description facultative, 2000 caractères au maximum, ou null.'),
  visibility: z.enum(['private', 'followers', 'public']).optional()
    .describe('Visibilité de la liste. Par défaut, Refract utilise private.'),
  idempotency_key: z.string().regex(IDEMPOTENCY_KEY_FORMAT).optional()
    .describe('UUID. Une clé unique est générée par défaut. Réutiliser la même clé uniquement pour rejouer une requête identique.'),
});

export function registerCreateList(server, client) {
  server.registerTool(
    'create_list',
    {
      description: 'Crée une liste personnalisée Refract (scope lists:write). Le nom doit être unique parmi vos listes. La visibilité est privée par défaut.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ name, description, visibility, idempotency_key: idempotencyKey }, { signal }) => {
      try {
        const list = listSchema.safeParse(await client.createList({ name, description, visibility, idempotencyKey, signal }));
        if (!list.success) {
          throw new RefractError('Refract returned an invalid list.', { code: 'INVALID_RESPONSE' });
        }
        const output = { data: list.data };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
