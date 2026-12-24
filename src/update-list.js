import * as z from 'zod/v4';
import { needsPreview, previewList } from './approval-preview.js';
import { listSchema } from './get-lists.js';
import { textSchema, quoteListMetadata } from './list-fields.js';
import { REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT)
    .describe('Identifiant id de la liste renvoyé par get_lists.'),
  name: textSchema(1, 200).optional()
    .describe('Nouveau nom, de 1 à 200 caractères, unique parmi vos listes. Omis : inchangé.'),
  description: textSchema(0, 2000).nullable().optional()
    .describe('Nouvelle description, 2000 caractères au maximum. La valeur null efface la description.'),
  visibility: z.enum(['private', 'followers', 'public']).optional()
    .describe('Nouvelle visibilité. Omise : inchangée. public et followers exigent une approbation par formulaire MCP.'),
});

function approvalPrompt(list, { name, description, visibility }) {
  const fields = [
    name === undefined ? 'Nom inchangé.' : `Nouveau nom ${quoteListMetadata(name)}.`,
    description === undefined ? 'Description inchangée.' : description === null
      ? 'Description effacée (null).' : `Nouvelle description ${quoteListMetadata(description)}.`,
    visibility === undefined ? 'Visibilité inchangée.' : visibility === 'private'
      ? 'La liste sera visible uniquement par vous.'
      : `La liste sera visible ${visibility === 'public' ? 'par tous' : 'par vos abonnés'}. Le nom, la description et le contenu existant de la liste seront visibles par ce même public.`,
  ];
  return {
    message: `${list} Modification de cette liste.\n\n${fields.join('\n')}\n\nLes champs omis restent inchangés. Confirmez-vous ces modifications ?`,
    description: 'Je confirme les modifications et leurs effets affichés pour cette liste.',
  };
}

export function createUpdateListRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_list_update',
    invalidMessage: 'Cette modification exige une approbation explicite valide. Relancez l’appel pour demander une nouvelle approbation.',
    unavailableMessage: 'Cette modification exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
  });
  return (server, context) => server.registerTool(
    'update_list',
    {
      description: 'Modifie les champs fournis d’une liste Refract (scope lists:write). Le nom doit rester unique parmi vos listes. Le partage public ou followers et l’effacement de description par null exigent une approbation par formulaire MCP.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, name, description, visibility }, { mcpReq }) => {
      const metadata = { id, name, description, visibility };
      try {
        if (visibility === 'public' || visibility === 'followers' || description === null) {
          client.assertShareableListMetadata(metadata);
          const prompt = needsPreview(mcpReq, context)
            ? approvalPrompt(await previewList(client, id, mcpReq.signal), metadata) : undefined;
          const approvalResult = approval.require(mcpReq, context, JSON.stringify(metadata), prompt);
          if (approvalResult) return approvalResult;
        } else if (isApprovalContinuation(mcpReq)) {
          return approval.invalid();
        }
        const list = listSchema.safeParse(await client.updateList(id, { name, description, visibility, signal: mcpReq.signal }));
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
