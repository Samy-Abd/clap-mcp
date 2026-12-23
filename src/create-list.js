import * as z from 'zod/v4';
import { textSchema } from './list-fields.js';
import { listSchema } from './get-lists.js';
import { IDEMPOTENCY_KEY_FORMAT, RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const visibilityDescription = 'Visibilité privée par défaut. Les valeurs public et followers exigent une approbation par formulaire MCP.';

const inputSchema = z.strictObject({
  name: textSchema(1, 200).describe('Nom de la liste, de 1 à 200 caractères, unique parmi vos listes.'),
  description: textSchema(0, 2000).nullable().optional()
    .describe('Description facultative, 2000 caractères au maximum, ou null.'),
  visibility: z.enum(['private', 'followers', 'public']).optional()
    .describe(visibilityDescription),
  idempotency_key: z.string().regex(IDEMPOTENCY_KEY_FORMAT).optional()
    .describe('UUID. Une clé unique est générée par défaut. Réutiliser la même clé uniquement pour rejouer une requête identique.'),
});

function quoteMetadata(value) {
  // Keep the entire value visible as JSON text without introducing markup or control characters.
  const escaped = JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}`<>&]/gu, (character) =>
    character.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));
  return `\`${escaped}\``;
}

function approvalPrompt({ name, description, visibility }) {
  const audience = visibility === 'public' ? 'par tous' : 'par vos abonnés';
  const descriptionText = description == null ? 'Aucune description.' : `Description ${quoteMetadata(description)}.`;
  return {
    message: `La liste Refract sera créée vide et visible ${audience}. Son nom et sa description seront visibles par ce même public.\n\n`
      + `Nom ${quoteMetadata(name)}. ${descriptionText}\n\nConfirmez-vous cette création et ce partage ?`,
    description: 'Je confirme la création et le partage de cette liste avec le nom et la description affichés.',
  };
}

export function createCreateListRegistration(client) {
  const approval = createToolApproval({
    key: 'confirm_list_creation_sharing',
    invalidMessage: 'Le partage exige une approbation explicite valide pour cette création. Relancez l’appel pour demander une nouvelle approbation.',
    unavailableMessage: 'Le partage exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
  });

  return (server, context) => server.registerTool(
    'create_list',
    {
      description: `Crée une liste personnalisée Refract (scope lists:write). Le nom doit être unique parmi vos listes. ${visibilityDescription}`,
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ name, description, visibility, idempotency_key: idempotencyKey }, { mcpReq }) => {
      const metadata = { name, description, visibility, idempotencyKey };
      try {
        if (visibility === 'public' || visibility === 'followers') {
          client.assertShareableListMetadata(metadata);
          const approvalResult = approval.require(mcpReq, context, JSON.stringify(metadata), approvalPrompt(metadata));
          if (approvalResult) return approvalResult;
        } else if (isApprovalContinuation(mcpReq)) {
          return approval.invalid();
        }

        const list = listSchema.safeParse(await client.createList({ ...metadata, signal: mcpReq.signal }));
        if (!list.success) {
          throw new RefractError('Refract returned an invalid list.', { code: 'INVALID_RESPONSE' });
        }
        const output = { data: list.data };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
