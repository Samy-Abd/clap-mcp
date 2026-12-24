import * as z from 'zod/v4';
import { describeWork, MISSING_WORK, unverifiedReason, unverifiedWork } from './approval-preview.js';
import { t } from './language.js';
import { LIBRARY_STATUSES, RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe(t('ids.refract ID of the movie, show or anime', 'Identifiant ids.refract du film, de la série ou de l’anime')),
  status: z.enum(LIBRARY_STATUSES).describe(t('Status to apply. The up_to_date status is only for shows.', 'Statut à appliquer. Le statut up_to_date est réservé aux séries.')),
});

export function createSetStatusRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_status_completion',
    invalidMessage: t('This change requires a valid explicit approval for this title and status. Call the tool again to request a new approval.', 'Ce changement exige une approbation explicite valide pour cette œuvre et ce statut. Relancez l’appel pour demander une nouvelle approbation.'),
    unavailableMessage: t('This change requires an MCP client that supports forms. Use MCP 2026-07-28 over HTTP or a compatible client over stdio.', 'Ce changement exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.'),
  });
  return (server, context) => server.registerTool(
    'set_status',
    {
      description: t('Adds a title to the Refract library or changes its status (scope library:write). The planned status puts the title on the watchlist. The completed status can record a movie’s first watch. An MCP form requires explicit approval for a movie or a title of unknown type.', 'Ajoute une œuvre à la bibliothèque Refract ou modifie son statut (scope library:write). Le statut planned place l’œuvre dans la liste à voir. Le statut completed peut enregistrer le premier visionnage d’un film. Un formulaire MCP exige un accord explicite pour un film ou une œuvre dont le type est inconnu.'),
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, status }, { mcpReq }) => {
      const { signal } = mcpReq;
      try {
        if (client.containsCredential(id)) {
          throw new RefractError('Invalid Refract ID.', { code: 'INVALID_REQUEST' });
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
              work = unverifiedWork(id, unverifiedReason(error, signal, 'library:read', MISSING_WORK));
            }
          }
          if (needsApproval) {
            const result = approval.require(mcpReq, context, target, {
              message: t(`${work} Change to status ${status}. `, `${work} Passage au statut ${status}. `)
                + t('This change adds the title to the library or replaces its status. ', 'Ce changement ajoute l’œuvre à la bibliothèque ou remplace son statut. ')
                + t('If it is a movie, Refract can record its first watch. Do you confirm this change?', 'S’il s’agit d’un film, Refract peut enregistrer son premier visionnage. Confirmez-vous ce changement ?'),
              description: t('I confirm the completed status and the possible recording of this movie’s first watch.', 'Je confirme le statut completed et l’éventuel enregistrement du premier visionnage de ce film.'),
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
