import * as z from 'zod/v4';
import { listItemSchema } from './get-list-items.js';
import { listPageSchema } from './get-lists.js';
import { PAGE_LIMIT, REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe('Identifiant de la liste, renvoyé par get_lists'),
  item_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe('Identifiant ids.refract de l’œuvre'),
  action: z.enum(['add', 'remove']),
});

const MAX_VISIBILITY_PAGES = 5;

async function findListVisibility(client, id, signal) {
  const seen = new Set();
  let cursor;
  for (let index = 0; index < MAX_VISIBILITY_PAGES; index++) {
    const page = listPageSchema.safeParse(await client.lists({ cursor, limit: PAGE_LIMIT, signal }));
    if (!page.success) return;
    const { data, next_cursor: nextCursor } = page.data;
    if (seen.has(nextCursor)) return;
    const matches = data.filter((list) => list.id === id);
    if (matches.length === 1) return matches[0].visibility;
    if (matches.length > 1 || nextCursor === null) return;
    seen.add(nextCursor);
    cursor = nextCursor;
  }
}

function approvalPrompt(id, itemId, action, visibility) {
  if (action === 'remove') {
    return {
      message: `Le retrait supprime l’entrée de l’œuvre ${itemId} et sa position dans la liste ${id}. Confirmez-vous ce retrait ?`,
      description: 'Je confirme le retrait de cette œuvre de cette liste.',
    };
  }

  const audience = {
    public: 'La liste est publique lors de la vérification.',
    followers: 'La liste est visible des abonnés lors de la vérification.',
  };
  const observed = Object.hasOwn(audience, visibility) ? audience[visibility] : 'La visibilité de la liste reste indéterminée.';
  return {
    message: `Ajout de l’œuvre ${itemId} à la fin de la liste ${id}, ou maintien de sa position si elle y figure déjà. `
      + `${observed} Selon la visibilité au moment de l’écriture, sa présence peut être visible des abonnés ou du public. Confirmez-vous cet ajout ?`,
    description: 'Je confirme l’ajout de cette œuvre à cette liste et sa visibilité éventuelle.',
  };
}

function result(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

export function createModifyListItemsRegistration(client) {
  const approval = createToolApproval({
    key: 'confirm_list_item_change',
    invalidMessage: 'Cette modification exige une approbation explicite valide pour la liste, l’œuvre et l’action. Relancez l’appel pour demander une nouvelle approbation.',
    unavailableMessage: 'Cette modification exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
  });

  return function registerModifyListItems(server, context) {
    server.registerTool('modify_list_items', {
      description: 'Ajoute une œuvre à une liste ou la retire (scope lists:write). Le serveur demande un accord explicite via un formulaire MCP pour tout retrait et pour un ajout lorsque la liste est partagée ou que sa visibilité reste indéterminée.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    }, async ({ id, item_id: itemId, action }, { mcpReq }) => {
      const { signal } = mcpReq;
      try {
        const checkVisibility = action === 'add' && !isApprovalContinuation(mcpReq);
        const visibility = checkVisibility ? await findListVisibility(client, id, signal) : undefined;
        const privateAdd = visibility === 'private';
        if (!privateAdd) {
          const approvalResult = approval.require(mcpReq, context, `${action}:${id}:${itemId}`,
            approvalPrompt(id, itemId, action, visibility));
          if (approvalResult) return approvalResult;
        }

        const response = await client.modifyListItem(id, itemId, action, {
          signal,
          beforeRetry: privateAdd ? async () => await findListVisibility(client, id, signal) === 'private' : undefined,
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
