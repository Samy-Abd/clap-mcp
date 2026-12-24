import * as z from 'zod/v4';
import { describeWork, unverifiedReason, unverifiedWork } from './approval-preview.js';
import { LIBRARY_STATUSES, RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe('Identifiant ids.refract du film, de la série ou de l’anime'),
  status: z.enum(LIBRARY_STATUSES).describe('Statut à appliquer. Le statut up_to_date est réservé aux séries.'),
});

export function createSetStatusRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_status_completion',
    invalidMessage: 'Ce changement exige une approbation explicite valide pour cette œuvre et ce statut. Relancez l’appel pour demander une nouvelle approbation.',
    unavailableMessage: 'Ce changement exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
  });
  return (server, context) => server.registerTool(
    'set_status',
    {
      description: 'Ajoute une œuvre à la bibliothèque Refract ou modifie son statut (scope library:write). Le statut planned place l’œuvre dans la liste à voir. Le statut completed peut enregistrer le premier visionnage d’un film. Un formulaire MCP exige un accord explicite pour un film ou une œuvre dont le type est inconnu.',
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, status }, { mcpReq }) => {
      const { signal } = mcpReq;
      try {
        if (client.containsCredential(id)) {
          throw new RefractError('Identifiant Refract invalide.', { code: 'INVALID_REQUEST' });
        }
        if (status !== 'completed') {
          if (isApprovalContinuation(mcpReq)) return approval.invalid();
        } else {
          const target = JSON.stringify({ id, status });
          let needsApproval = true;
          let work;
          if (!isApprovalContinuation(mcpReq)) {
            try {
              // libraryEntry validates the returned type and exact ids.refract.
              const entry = await client.libraryEntry(id, { signal });
              needsApproval = entry.type !== 'show';
              work = describeWork(id, entry);
            } catch (error) {
              // Type inconnu : l’accord reste exigé et le formulaire signale le titre non vérifié.
              work = unverifiedWork(id, unverifiedReason(error, signal, 'library:read', 'œuvre absente de la bibliothèque Refract'));
            }
          }
          if (needsApproval) {
            const result = approval.require(mcpReq, context, target, {
              message: `${work} Passage au statut ${status}. `
                + 'Ce changement ajoute l’œuvre à la bibliothèque ou remplace son statut. '
                + 'S’il s’agit d’un film, Refract peut enregistrer son premier visionnage. Confirmez-vous ce changement ?',
              description: 'Je confirme le statut completed et l’éventuel enregistrement du premier visionnage de ce film.',
            });
            if (result) return result;
          }
        }
        const data = await client.setStatus(id, { status, signal });
        const output = { data };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
