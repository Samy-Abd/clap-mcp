import { acceptedContent, CLIENT_CAPABILITIES_META_KEY, inputRequired } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { createPendingConfirmations } from './pending-confirmations.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe('Identifiant ids.refract du film, de la série ou de l’anime'),
  action: z.enum(['add', 'remove']).describe('Action sur la liste à voir'),
});

const confirmationKey = 'confirm_watchlist_removal';
const confirmationForm = z.object({
  confirm: z.boolean().describe('Je confirme le retrait de cette œuvre de ma liste à voir.'),
});
const confirmationSchema = z.strictObject(confirmationForm.shape);

function toolResult(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

function confirmationError(code, message) {
  return { isError: true, ...toolResult({ code, message }) };
}

function invalidConfirmation() {
  return confirmationError('INVALID_CONFIRMATION',
    'Le retrait exige une approbation explicite valide pour cette œuvre. Relancez le retrait pour demander une nouvelle approbation.');
}

export function createSetWatchlistRegistration(client) {
  const pendingConfirmations = createPendingConfirmations();

  return function registerSetWatchlist(server, { era, requestInfo }) {
    server.registerTool(
      'set_watchlist',
      {
        description: 'Ajoute une œuvre à la liste à voir Refract ou l’en retire (scope library:write). '
          + 'Pour un retrait, le serveur transmet l’aperçu au client MCP et exige l’accord explicite de l’utilisateur via un formulaire.',
        inputSchema,
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      },
      async ({ id, action }, { mcpReq }) => {
        const { signal, inputResponses, droppedInputResponseKeys } = mcpReq;
        const requestState = mcpReq.requestState();
        const isContinuation = requestState !== undefined || inputResponses !== undefined;

        try {
          if (action === 'add') {
            if (isContinuation) return invalidConfirmation();
            return toolResult({ data: await client.addToWatchlist(id, { signal }) });
          }

          if (era === 'legacy' && requestInfo) {
            return confirmationError('CONFIRMATION_UNAVAILABLE',
              'Le retrait exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.');
          }

          const target = `${era}:${id}`;
          if (!isContinuation) {
            const preview = inputRequired.elicit({
              message: `Retrait de l’œuvre Refract ${id} de la liste à voir. `
                + 'Ce retrait enlève l’entrée de statut planned de la bibliothèque. '
                + 'Refract refuse le retrait si son statut est différent de planned ou si elle a une note, une critique ou un visionnage. '
                + 'Confirmez-vous ce retrait ?',
              requestedSchema: confirmationForm,
            });
            return inputRequired({
              inputRequests: { [confirmationKey]: preview },
              requestState: pendingConfirmations.issue(target),
            });
          }

          if (!pendingConfirmations.consume(requestState, target)
            || (era === 'modern' && !supportsFormElicitation(mcpReq.envelope))
            || droppedInputResponseKeys?.length
            || acceptedContent(inputResponses, confirmationKey, confirmationSchema)?.confirm !== true) {
            return invalidConfirmation();
          }

          await client.removeFromWatchlist(id, { signal });
          return toolResult({ data: { id, action, on_watchlist: false } });
        } catch (error) {
          return refractErrorResponse(error);
        }
      },
    );
  };
}

function supportsFormElicitation(envelope) {
  const elicitation = envelope?.[CLIENT_CAPABILITIES_META_KEY]?.elicitation;
  // The SDK also accepts a bare elicitation capability for forms.
  return elicitation && (elicitation.form || !elicitation.url);
}
