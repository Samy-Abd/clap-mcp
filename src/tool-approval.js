import { acceptedContent, CLIENT_CAPABILITIES_META_KEY, inputRequired } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { createPendingConfirmations } from './pending-confirmations.js';

const confirmationSchema = z.strictObject({ confirm: z.boolean() });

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

export function createToolApproval({ key, invalidMessage, unavailableMessage }) {
  const pending = createPendingConfirmations();
  const invalid = () => confirmationError('INVALID_CONFIRMATION', invalidMessage);

  return {
    invalid,
    // A result pauses or rejects the tool call. Undefined means approval was consumed.
    require(mcpReq, { era, requestInfo }, target, { message, description } = {}) {
      if (era === 'legacy' && requestInfo) {
        return confirmationError('CONFIRMATION_UNAVAILABLE', unavailableMessage);
      }

      const approvalTarget = `${era}:${target}`;
      if (!isApprovalContinuation(mcpReq)) {
        return inputRequired({
          inputRequests: {
            [key]: inputRequired.elicit({
              message,
              requestedSchema: z.object({ confirm: z.boolean().describe(description) }),
            }),
          },
          requestState: pending.issue(approvalTarget),
        });
      }

      if (!pending.consume(mcpReq.requestState(), approvalTarget)
        || (era === 'modern' && !supportsFormElicitation(mcpReq.envelope))
        || mcpReq.droppedInputResponseKeys?.length
        || acceptedContent(mcpReq.inputResponses, key, confirmationSchema)?.confirm !== true) {
        return invalid();
      }
    },
  };
}
