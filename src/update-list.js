import * as z from 'zod/v4';
import { listSchema } from './get-lists.js';
import { textSchema } from './list-fields.js';
import { REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT)
    .describe('Identifiant id de la liste renvoyé par get_lists.'),
  name: textSchema(1, 200).optional()
    .describe('Nouveau nom, de 1 à 200 caractères, unique parmi vos listes. Omis : inchangé.'),
  description: textSchema(0, 2000).nullable().optional()
    .describe('Nouvelle description, 2000 caractères au maximum. La valeur null efface la description.'),
  visibility: z.enum(['private', 'followers', 'public']).optional()
    .describe('Nouvelle visibilité. Omise : inchangée.'),
});

export function registerUpdateList(server, client) {
  server.registerTool(
    'update_list',
    {
      description: 'Modifie les champs fournis d’une liste Refract (scope lists:write). Le nom doit rester unique parmi vos listes.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, name, description, visibility }, { signal }) => {
      try {
        const list = listSchema.safeParse(await client.updateList(id, { name, description, visibility, signal }));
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
