import * as z from 'zod/v4';
import { needsPreview, previewList } from './approval-preview.js';
import { t } from './language.js';
import { listSchema } from './get-lists.js';
import { textSchema, quoteListMetadata } from './list-fields.js';
import { REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { refractErrorResponse } from './tool-response.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT)
    .describe(t('List id returned by get_lists.', 'Identifiant id de la liste renvoyé par get_lists.')),
  name: textSchema(1, 200).optional()
    .describe(t(
      'New name, 1 to 200 characters, unique among your lists. Omitted: unchanged.',
      'Nouveau nom, de 1 à 200 caractères, unique parmi vos listes. Omis : inchangé.',
    )),
  description: textSchema(0, 2000).nullable().optional()
    .describe(t(
      'New description, 2000 characters at most. The value null clears the description.',
      'Nouvelle description, 2000 caractères au maximum. La valeur null efface la description.',
    )),
  visibility: z.enum(['private', 'followers', 'public']).optional()
    .describe(t(
      'New visibility. Omitted: unchanged. public and followers require approval through an MCP form.',
      'Nouvelle visibilité. Omise : inchangée. public et followers exigent une approbation par formulaire MCP.',
    )),
});

function visibilityEffect(visibility) {
  if (visibility === undefined) return t('Visibility unchanged.', 'Visibilité inchangée.');
  if (visibility === 'private') return t('The list will be visible only to you.', 'La liste sera visible uniquement par vous.');
  const audience = visibility === 'public' ? t('to everyone', 'par tous') : t('to your followers', 'par vos abonnés');
  return t(
    `The list will be visible ${audience}. The name, description, and existing contents of the list will be visible to that same audience.`,
    `La liste sera visible ${audience}. Le nom, la description et le contenu existant de la liste seront visibles par ce même public.`,
  );
}

function approvalPrompt(list, { name, description, visibility }) {
  const fields = [
    name === undefined
      ? t('Name unchanged.', 'Nom inchangé.')
      : t(`New name ${quoteListMetadata(name)}.`, `Nouveau nom ${quoteListMetadata(name)}.`),
    description === undefined ? t('Description unchanged.', 'Description inchangée.') : description === null
      ? t('Description cleared (null).', 'Description effacée (null).')
      : t(`New description ${quoteListMetadata(description)}.`, `Nouvelle description ${quoteListMetadata(description)}.`),
    visibilityEffect(visibility),
  ];
  return {
    message: t(
      `${list} Changes to this list.\n\n${fields.join('\n')}\n\nOmitted fields stay unchanged. Do you confirm these changes?`,
      `${list} Modification de cette liste.\n\n${fields.join('\n')}\n\nLes champs omis restent inchangés. Confirmez-vous ces modifications ?`,
    ),
    description: t(
      'I confirm the changes and their effects shown for this list.',
      'Je confirme les modifications et leurs effets affichés pour cette liste.',
    ),
  };
}

export function createUpdateListRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_list_update',
    invalidMessage: t(
      'This change requires a valid explicit approval. Call the tool again to request a new approval.',
      'Cette modification exige une approbation explicite valide. Relancez l’appel pour demander une nouvelle approbation.',
    ),
    unavailableMessage: t(
      'This change requires an MCP client that supports forms. Use MCP 2026-07-28 over HTTP or a compatible client over stdio.',
      'Cette modification exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
    ),
  });
  return (server, context) => server.registerTool(
    'update_list',
    {
      description: t(
        'Updates the provided fields of a Refract list (lists:write scope). The name must stay unique among your lists. Sharing as public or followers, and clearing the description with null, require approval through an MCP form.',
        'Modifie les champs fournis d’une liste Refract (scope lists:write). Le nom doit rester unique parmi vos listes. Le partage public ou followers et l’effacement de description par null exigent une approbation par formulaire MCP.',
      ),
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
