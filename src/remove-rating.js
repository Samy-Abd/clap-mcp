import * as z from 'zod/v4';
import { needsPreview, previewWork } from './approval-preview.js';
import { REFRACT_ID_FORMAT } from './refract-client.js';
import { createToolApproval } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  target: z.enum(['movie', 'show', 'episode']),
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT)
    .describe('Identifiant ids.refract du film ou de la série, y compris pour un épisode.'),
  season: z.int().min(0).max(10000).optional().describe('Saison TMDB pour un épisode.'),
  number: z.int().min(1).max(100000).optional().describe('Numéro TMDB dans la saison pour un épisode.'),
}).refine(({ target, season, number }) => target === 'episode'
  ? season !== undefined && number !== undefined
  : season === undefined && number === undefined,
  { message: 'La saison et le numéro TMDB sont requis et réservés aux épisodes.' });

function result(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

function approvalPrompt(work, { target, season, number }) {
  const message = target === 'episode'
    ? `La note de l’épisode ${number} de la saison ${season} (numérotation TMDB) de cette série sera supprimée.`
    : `La note ${target === 'movie' ? 'de ce film' : 'de cette série'} sera supprimée. La critique éventuelle est conservée.`;
  return {
    message: `${work} ${message} Confirmez-vous cette suppression ?`,
    description: 'Je confirme la suppression de cette note.',
  };
}

export function createRemoveRatingRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_rating_removal',
    invalidMessage: 'La suppression exige une approbation explicite valide pour cette note. Relancez l’appel pour demander une nouvelle approbation.',
    unavailableMessage: 'La suppression exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
  });

  return (server, context) => server.registerTool('remove_rating', {
    description: 'Supprime une note (scope ratings:write). Le serveur présente la cible et les effets dans un formulaire MCP et exige l’accord explicite de l’utilisateur. La critique éventuelle de film ou de série est conservée.',
    inputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, async ({ target, id, season, number }, { mcpReq }) => {
    const resource = target === 'episode' ? { target, id, season, number } : { target, id };
    try {
      const prompt = needsPreview(mcpReq, context)
        ? approvalPrompt(await previewWork(client, id, mcpReq.signal), resource) : undefined;
      const approvalResult = approval.require(mcpReq, context, JSON.stringify(resource), prompt);
      if (approvalResult) return approvalResult;

      await client.removeRating(id, { target, season, number, signal: mcpReq.signal });
      return result({ data: { ...resource, removed: true } });
    } catch (error) {
      return refractErrorResponse(error);
    }
  });
}
