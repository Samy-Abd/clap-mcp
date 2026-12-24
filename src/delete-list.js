import * as z from 'zod/v4';
import { describeList, needsPreview } from './approval-preview.js';
import { findOwnedList } from './find-owned-list.js';
import { REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { createToolApproval } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).describe('Identifiant de liste renvoyé par get_lists.'),
});

const DELETION_EFFECT = 'La liste et toutes ses entrées seront supprimées.';

function approvalPrompt(id, list, reason) {
  return {
    message: `${describeList(id, list, reason)} ${DELETION_EFFECT} Confirmez-vous cette suppression ?`,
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
      if (needsPreview(mcpReq, context)) {
        let list;
        let reason;
        try {
          list = await findOwnedList(client, id, signal);
        } catch (error) {
          if (signal?.aborted || !(error instanceof RefractError) || error.code === 'REQUEST_CANCELLED') throw error;
          if (error.code === 'INSUFFICIENT_SCOPE') reason = 'le jeton n’a pas le scope lists:read';
        }
        if (signal?.aborted) throw new RefractError('Refract lists request cancelled.', { code: 'REQUEST_CANCELLED' });
        prompt = approvalPrompt(id, list, reason);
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
