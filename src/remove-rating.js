import * as z from 'zod/v4';
import { needsPreview, previewWork } from './approval-preview.js';
import { t } from './language.js';
import { REFRACT_ID_FORMAT } from './refract-client.js';
import { createToolApproval } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  target: z.enum(['movie', 'show', 'episode']),
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT)
    .describe(t('ids.refract ID of the movie or show, including for an episode.', 'Identifiant ids.refract du film ou de la série, y compris pour un épisode.')),
  season: z.int().min(0).max(10000).optional().describe(t('TMDB season, for an episode.', 'Saison TMDB pour un épisode.')),
  number: z.int().min(1).max(100000).optional().describe(t('TMDB number within the season, for an episode.', 'Numéro TMDB dans la saison pour un épisode.')),
}).refine(({ target, season, number }) => target === 'episode'
  ? season !== undefined && number !== undefined
  : season === undefined && number === undefined,
  { message: t('The TMDB season and number are required for episodes and only allowed for them.', 'La saison et le numéro TMDB sont requis et réservés aux épisodes.') });

function result(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

function approvalPrompt(work, { target, season, number }) {
  const message = target === 'episode'
    ? t(
      `The rating of episode ${number} of season ${season} (TMDB numbering) of this show will be deleted.`,
      `La note de l’épisode ${number} de la saison ${season} (numérotation TMDB) de cette série sera supprimée.`,
    )
    : target === 'movie'
      ? t('The rating of this movie will be deleted. Any review is kept.', 'La note de ce film sera supprimée. La critique éventuelle est conservée.')
      : t('The rating of this show will be deleted. Any review is kept.', 'La note de cette série sera supprimée. La critique éventuelle est conservée.');
  return {
    message: t(`${work} ${message} Do you confirm this deletion?`, `${work} ${message} Confirmez-vous cette suppression ?`),
    description: t('I confirm the deletion of this rating.', 'Je confirme la suppression de cette note.'),
  };
}

export function createRemoveRatingRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_rating_removal',
    invalidMessage: t('Deletion requires a valid explicit approval for this rating. Call the tool again to request a new approval.', 'La suppression exige une approbation explicite valide pour cette note. Relancez l’appel pour demander une nouvelle approbation.'),
    unavailableMessage: t('Deletion requires an MCP client that supports forms. Use MCP 2026-07-28 over HTTP or a compatible client over stdio.', 'La suppression exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.'),
  });

  return (server, context) => server.registerTool('remove_rating', {
    description: t('Deletes a rating (scope ratings:write). The server shows the target and the effects in an MCP form and requires the user’s explicit approval. Any movie or show review is kept.', 'Supprime une note (scope ratings:write). Le serveur présente la cible et les effets dans un formulaire MCP et exige l’accord explicite de l’utilisateur. La critique éventuelle de film ou de série est conservée.'),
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
