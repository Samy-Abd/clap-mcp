import * as z from 'zod/v4';
import { needsPreview, previewWork } from './approval-preview.js';
import { t } from './language.js';
import { RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const visibilityDescription = t('Explicit visibility of the rating. The public and followers values require approval through an MCP form.', 'Visibilité explicite de la note. Les valeurs public et followers exigent une approbation par formulaire MCP.');

const inputSchema = z.strictObject({
  target: z.enum(['show', 'movie', 'episode']).describe(t('Movie (movie), show or anime (show), or episode (episode)', 'Film (movie), série ou anime (show), ou épisode (episode)')),
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)
    .describe(t('ids.refract ID of the movie or show. For an episode, provide the ID of its show.', 'Identifiant ids.refract du film ou de la série. Pour un épisode, fournir celui de sa série.')),
  value: z.int().min(1).max(10).describe(t('Whole-number rating from 1 to 10', 'Note entière de 1 à 10')),
  visibility: z.enum(['public', 'followers', 'private']).describe(visibilityDescription),
  season: z.int().min(0).max(10000).optional()
    .describe(t('Season in TMDB numbering. Required for episodes and only allowed for them.', 'Saison dans la numérotation TMDB. Requise et réservée aux épisodes.')),
  number: z.int().min(1).max(100000).optional()
    .describe(t('Episode number within the TMDB season. Required for episodes and only allowed for them.', 'Numéro de l’épisode dans la saison TMDB. Requis et réservé aux épisodes.')),
}).refine(
  ({ target, season }) => target === 'episode' ? season !== undefined : season === undefined,
  { path: ['season'], message: t('The season is required for episodes and only allowed for them.', 'La saison est requise et réservée aux épisodes.') },
).refine(
  ({ target, number }) => target === 'episode' ? number !== undefined : number === undefined,
  { path: ['number'], message: t('The number is required for episodes and only allowed for them.', 'Le numéro est requis et réservé aux épisodes.') },
);

function matchesRating(data, id, { target, value, season, number }) {
  if (data?.target !== target || data.value !== value) return false;

  const { work, episode } = data;
  if (target !== 'episode') {
    return episode === null && (work === null || (work?.type === target && work.ids?.refract === id));
  }

  return work === null && (episode === null || (
    (episode?.season === null || episode?.season === season)
    && (episode?.number === null || episode?.number === number)
  ));
}

function approvalPrompt(work, { target, value, visibility, season, number }) {
  const resource = target === 'episode'
    ? t(
      `episode ${number} of season ${season} (TMDB numbering) of this show`,
      `l’épisode ${number} de la saison ${season} (numérotation TMDB) de cette série`,
    )
    : target === 'movie' ? t('this movie', 'ce film') : t('this show or anime', 'cette série ou cet anime');
  const audience = visibility === 'public'
    ? t('public (visible to everyone)', 'publique (visible par tous)')
    : t('visible to your followers', 'visible par vos abonnés');
  return {
    message: t(`${work} For ${resource}, the rating of ${value}/10 will be ${audience}. `, `${work} Pour ${resource}, la note de ${value}/10 sera ${audience}. `)
      + t('If a rating already exists, its value and visibility will be replaced. Do you confirm this sharing?', 'Si une note existe déjà, sa valeur et sa visibilité seront remplacées. Confirmez-vous ce partage ?'),
    description: t('I confirm that this rating and its visibility should be saved.', 'Je confirme l’enregistrement de cette note et sa visibilité.'),
  };
}

export function createSetRatingRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_rating_sharing',
    invalidMessage: t('Sharing requires a valid explicit approval for this rating. Call the tool again to request a new approval.', 'Le partage exige une approbation explicite valide pour cette note. Relancez l’appel pour demander une nouvelle approbation.'),
    unavailableMessage: t('Sharing requires an MCP client that supports forms. Use MCP 2026-07-28 over HTTP or a compatible client over stdio.', 'Le partage exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.'),
  });

  return (server, context) => server.registerTool(
    'set_rating',
    {
      description: t(
        `Sets or changes a rating for a movie, show, anime or episode in Refract (scope ratings:write). No prior watch is required. ${visibilityDescription}`,
        `Attribue ou modifie une note de film, série, anime ou épisode dans Refract (scope ratings:write). Aucun visionnage préalable requis. ${visibilityDescription}`,
      ),
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, target, value, visibility, season, number }, { mcpReq }) => {
      const rating = { target, value, visibility, season, number };
      try {
        if (visibility === 'private') {
          if (isApprovalContinuation(mcpReq)) return approval.invalid();
        } else {
          const resource = { id, ...rating };
          const prompt = needsPreview(mcpReq, context)
            ? approvalPrompt(await previewWork(client, id, mcpReq.signal), resource) : undefined;
          const approvalResult = approval.require(mcpReq, context, JSON.stringify(resource), prompt);
          if (approvalResult) return approvalResult;
        }

        const data = await client.setRating(id, { ...rating, signal: mcpReq.signal });
        if (!matchesRating(data, id, rating)) {
          throw new RefractError('Refract returned an invalid rating response.', { code: 'INVALID_RESPONSE' });
        }

        const output = { data };
        return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (error) {
        return refractErrorResponse(error);
      }
    },
  );
}
