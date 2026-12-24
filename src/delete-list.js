import * as z from 'zod/v4';
import { findOwnedList } from './find-owned-list.js';
import { REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe('Identifiant de liste renvoyé par get_lists.'),
});

const MAX_NAME_LENGTH = 120;
const DELETION_EFFECT = 'La liste et toutes ses entrées seront supprimées.';

function approvalPrompt(id, list) {
  const details = [];
  if (list) {
    const name = list.name.slice(0, MAX_NAME_LENGTH).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, ' ').trim();
    if (name) details.push(`Nom ${JSON.stringify(name + (list.name.length > MAX_NAME_LENGTH ? '…' : ''))}`);
    if (list.item_count >= 0) details.push(`${list.item_count} entrée(s)`);
  }
  const observed = details.length ? ` Métadonnées avant confirmation (${details.join(', ')}).` : '';
  return {
    message: `Liste Refract ID ${id}. ${DELETION_EFFECT}${observed} Confirmez-vous cette suppression ?`,
    description: 'Je confirme la suppression de cette liste et de toutes ses entrées.',
  };
}

export function createDeleteListRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_list_deletion',
    invalidMessage: 'La suppression exige une approbation explicite valide pour cette liste. Relancez l’appel pour demander une nouvelle approbation.',
    unavailableMessage: 'La suppression exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
  });

  return (server, context) => server.registerTool('delete_list', {
    description: 'Supprime une liste et toutes ses entrées (scope lists:write). Le serveur présente la cible et les effets dans un formulaire MCP et exige l’accord explicite de l’utilisateur.',
    inputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, async ({ id }, { mcpReq }) => {
    const { signal } = mcpReq;
    try {
      let prompt;
      if (!isApprovalContinuation(mcpReq) && !(context.era === 'legacy' && context.requestInfo)) {
        let list;
        try {
          list = await findOwnedList(client, id, signal);
        } catch (error) {
          if (signal?.aborted || !(error instanceof RefractError) || error.code === 'REQUEST_CANCELLED') throw error;
        }
        if (signal?.aborted) throw new RefractError('Refract lists request cancelled.', { code: 'REQUEST_CANCELLED' });
        prompt = approvalPrompt(id, list);
      }

      const approvalResult = approval.require(mcpReq, context, id, prompt);
      if (approvalResult) return approvalResult;

      await client.deleteList(id, { signal });
      const output = { data: { id, deleted: true } };
      return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
    } catch (error) {
      return refractErrorResponse(error);
    }
  });
}
