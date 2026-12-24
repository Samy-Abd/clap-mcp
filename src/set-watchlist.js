import * as z from 'zod/v4';
import { needsPreview, previewWork } from './approval-preview.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { t } from './language.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe(t('ids.refract ID of the movie, show or anime', 'Identifiant ids.refract du film, de la série ou de l’anime')),
  action: z.enum(['add', 'remove']).describe(t('Action on the watchlist', 'Action sur la liste à voir')),
});

function toolResult(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

export function createSetWatchlistRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_watchlist_removal',
    invalidMessage: t('Removal requires a valid explicit approval for this title. Call the tool again to request a new approval.', 'Le retrait exige une approbation explicite valide pour cette œuvre. Relancez le retrait pour demander une nouvelle approbation.'),
    unavailableMessage: t('Removal requires an MCP client that supports forms. Use MCP 2026-07-28 over HTTP or a compatible client over stdio.', 'Le retrait exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.'),
  });

  return function registerSetWatchlist(server, context) {
    server.registerTool(
      'set_watchlist',
      {
        description: t('Adds a title to the Refract watchlist or removes it (scope library:write). ', 'Ajoute une œuvre à la liste à voir Refract ou l’en retire (scope library:write). ')
          + t('For a removal, the server sends the preview to the MCP client and requires the user’s explicit approval through a form.', 'Pour un retrait, le serveur transmet l’aperçu au client MCP et exige l’accord explicite de l’utilisateur via un formulaire.'),
        inputSchema,
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      },
      async ({ id, action }, { mcpReq }) => {
        const { signal } = mcpReq;

        try {
          if (action === 'add') {
            if (isApprovalContinuation(mcpReq)) return approval.invalid();
            return toolResult({ data: await client.addToWatchlist(id, { signal }) });
          }

          const work = needsPreview(mcpReq, context) ? await previewWork(client, id, signal) : undefined;
          const approvalResult = approval.require(mcpReq, context, id, {
            message: `${work} `
              + t('Removal from the watchlist. ', 'Retrait de la liste à voir. ')
              + t('This removal deletes the library item with planned status. ', 'Ce retrait enlève l’entrée de statut planned de la bibliothèque. ')
              + t('Refract refuses the removal if the status is not planned or if the title has a rating, a review or a watch. ', 'Refract refuse le retrait si son statut est différent de planned ou si elle a une note, une critique ou un visionnage. ')
              + t('Do you confirm this removal?', 'Confirmez-vous ce retrait ?'),
            description: t('I confirm the removal of this title from my watchlist.', 'Je confirme le retrait de cette œuvre de ma liste à voir.'),
          });
          if (approvalResult) return approvalResult;

          await client.removeFromWatchlist(id, { signal });
          return toolResult({ data: { id, action, on_watchlist: false } });
        } catch (error) {
          return refractErrorResponse(error);
        }
      },
    );
  };
}
