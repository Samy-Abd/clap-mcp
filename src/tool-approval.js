import { acceptedContent, CLIENT_CAPABILITIES_META_KEY, inputRequired } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { createPendingConfirmations } from './pending-confirmations.js';

const confirmationSchema = z.strictObject({ confirm: z.boolean().optional() });

function confirmationError(code, message) {
  const output = { code, message };
  return { isError: true, structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

function supportsFormElicitation(envelope) {
  const elicitation = envelope?.[CLIENT_CAPABILITIES_META_KEY]?.elicitation;
  // The SDK also accepts a bare elicitation capability for forms.
  return elicitation && (elicitation.form || !elicitation.url);
}

export function isApprovalContinuation(mcpReq) {
  return mcpReq.requestState() !== undefined || mcpReq.inputResponses !== undefined;
}

export function createToolApproval({ key, invalidMessage, unavailableMessage, storage }) {
  const pending = createPendingConfirmations(storage && { ...storage, key });
  const invalid = () => confirmationError('INVALID_CONFIRMATION', invalidMessage);

  return {
    invalid,
    // A valid continuation runs onApproved with the stored snapshot, when supplied.
    require(mcpReq, { era, requestInfo, authInfo }, target, { message, description, snapshot, onApproved } = {}) {
      if (era === 'legacy' && requestInfo) {
        return confirmationError('CONFIRMATION_UNAVAILABLE', unavailableMessage);
      }

      // Sur HTTP, l’accord reste lié au client qui l’a demandé.
      const principal = authInfo?.extra?.principal?.binding;
      const approvalTarget = `${era}:${requestInfo ? 'http' : 'stdio'}:${principal ? `${principal}:` : ''}${target}`;
      if (!isApprovalContinuation(mcpReq)) {
        return inputRequired({
          inputRequests: {
            [key]: inputRequired.elicit({
              message,
              requestedSchema: z.object({ confirm: z.boolean().optional().describe(description) }),
            }),
          },
          requestState: pending.issue(approvalTarget, snapshot),
        });
      }

      const approval = pending.consume(mcpReq.requestState(), approvalTarget);
      if (!approval
        || (era === 'modern' && !supportsFormElicitation(mcpReq.envelope))
        || mcpReq.droppedInputResponseKeys?.length
        || acceptedContent(mcpReq.inputResponses, key, confirmationSchema)?.confirm !== true) {
        return invalid();
      }
      return onApproved?.(approval.snapshot);
    },
  };
}
