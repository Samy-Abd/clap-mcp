import * as z from 'zod/v4';
import { describeList, needsPreview, previewList, previewWork } from './approval-preview.js';
import { findOwnedList } from './find-owned-list.js';
import { listItemSchema } from './get-list-items.js';
import { t } from './language.js';
import { REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe(t('List ID, returned by get_lists', 'Identifiant de la liste, renvoyé par get_lists')),
  item_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe(t('ids.refract ID of the title', 'Identifiant ids.refract de l’œuvre')),
  action: z.enum(['add', 'remove']),
});

function approvalPrompt(work, list, action, visibility) {
  if (action === 'remove') {
    return {
      message: t(
        `${work} ${list} Removal: this title’s item and its position in the list will be deleted. Do you confirm this removal?`,
        `${work} ${list} Retrait : l’entrée de cette œuvre et sa position dans la liste seront supprimées. Confirmez-vous ce retrait ?`,
      ),
      description: t('I confirm the removal of this title from this list.', 'Je confirme le retrait de cette œuvre de cette liste.'),
    };
  }

  const audience = {
    public: t('The list is public at the time of the check.', 'La liste est publique lors de la vérification.'),
    followers: t('The list is visible to followers at the time of the check.', 'La liste est visible des abonnés lors de la vérification.'),
  };
  const observed = Object.hasOwn(audience, visibility)
    ? audience[visibility]
    : t('The visibility of the list is still unknown.', 'La visibilité de la liste reste indéterminée.');
  return {
    message: t(
      `${work} ${list} Adds the title at the end of this list, or keeps its position if it is already there. `,
      `${work} ${list} Ajout à la fin de cette liste, ou maintien de sa position si l’œuvre y figure déjà. `,
    ) + t(
      `${observed} Depending on the visibility at the time of writing, its presence may be visible to followers or to the public. Do you confirm this addition?`,
      `${observed} Selon la visibilité au moment de l’écriture, sa présence peut être visible des abonnés ou du public. Confirmez-vous cet ajout ?`,
    ),
    description: t(
      'I confirm adding this title to this list and its possible visibility.',
      'Je confirme l’ajout de cette œuvre à cette liste et sa visibilité éventuelle.',
    ),
  };
}

function result(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

export function createModifyListItemsRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_list_item_change',
    invalidMessage: t(
      'This change requires a valid explicit approval for the list, the title, and the action. Call the tool again to request a new approval.',
      'Cette modification exige une approbation explicite valide pour la liste, l’œuvre et l’action. Relancez l’appel pour demander une nouvelle approbation.',
    ),
    unavailableMessage: t(
      'This change requires an MCP client that supports forms. Use MCP 2026-07-28 over HTTP or a compatible client over stdio.',
      'Cette modification exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
    ),
  });

  return function registerModifyListItems(server, context) {
    server.registerTool('modify_list_items', {
      description: t(
        'Adds a title to a list or removes it (lists:write scope). The server requests explicit approval through an MCP form for every removal, and for an addition when the list is shared or its visibility is still unknown.',
        'Ajoute une œuvre à une liste ou la retire (scope lists:write). Le serveur demande un accord explicite via un formulaire MCP pour tout retrait et pour un ajout lorsque la liste est partagée ou que sa visibilité reste indéterminée.',
      ),
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    }, async ({ id, item_id: itemId, action }, { mcpReq }) => {
      const { signal } = mcpReq;
      try {
        const checkVisibility = action === 'add' && !isApprovalContinuation(mcpReq);
        const list = checkVisibility ? await findOwnedList(client, id, signal) : undefined;
        const visibility = list?.visibility;
        const privateAdd = visibility === 'private';
        if (!privateAdd) {
          let prompt;
          if (needsPreview(mcpReq, context)) {
            const listLine = action === 'add' ? describeList(id, list) : await previewList(client, id, signal);
            prompt = approvalPrompt(await previewWork(client, itemId, signal), listLine, action, visibility);
          }
          const approvalResult = approval.require(mcpReq, context, `${action}:${id}:${itemId}`, prompt);
          if (approvalResult) return approvalResult;
        }

        const response = await client.modifyListItem(id, itemId, action, {
          signal,
          beforeRetry: privateAdd ? async () => (await findOwnedList(client, id, signal))?.visibility === 'private' : undefined,
        });
        if (action === 'remove') return result({ data: { id, item_id: itemId, in_list: false } });
        const item = listItemSchema.safeParse(response);
        if (!item.success || item.data.ids.refract !== itemId) {
          throw new RefractError('Refract returned an invalid list item.', { code: 'INVALID_RESPONSE' });
        }
        return result({ data: item.data });
      } catch (error) {
        return refractErrorResponse(error);
      }
    });
  };
}
