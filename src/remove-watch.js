import * as z from 'zod/v4';
import { describeWork, displayText, needsPreview, previewWork, unverifiedReason } from './approval-preview.js';
import { t } from './language.js';
import { PAGE_LIMIT, REFRACT_ID_FORMAT } from './refract-client.js';
import { createToolApproval } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  type: z.enum(['movie_play', 'episode_watch']),
  play_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).optional()
    .describe(t('Play ID returned by get_history, for movie_play.', 'Identifiant de séance renvoyé par get_history pour movie_play.')),
  show_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).optional()
    .describe(t('ids.refract ID of the show, for episode_watch.', 'Identifiant ids.refract de la série pour episode_watch.')),
  season: z.int().min(0).max(10000).optional().describe(t('TMDB season, for episode_watch.', 'Saison TMDB pour episode_watch.')),
  number: z.int().min(1).max(100000).optional().describe(t('TMDB number within the season, for episode_watch.', 'Numéro TMDB dans la saison pour episode_watch.')),
}).refine(({ type, play_id, show_id, season, number }) => type === 'movie_play'
  ? play_id !== undefined && show_id === undefined && season === undefined && number === undefined
  : play_id === undefined && show_id !== undefined && season !== undefined && number !== undefined,
  { message: t('Provide only the parameters that match the watch type.', 'Fournissez uniquement les paramètres correspondant au type de visionnage.') },
);

function result(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

// Aucune route ne lit une séance par son identifiant : elle est cherchée dans l’historique des films.
const MAX_HISTORY_PAGES = 10;

async function previewPlay(client, playId, signal) {
  const unverified = reason => t(
    `Title and play date not verified (${reason}): check the ID before accepting, play ID ${playId}.`,
    `Titre et date de séance non vérifiés (${reason}) : contrôlez l’identifiant avant d’accepter, ID de séance ${playId}.`,
  );
  try {
    let cursor;
    for (let index = 0; index < MAX_HISTORY_PAGES; index++) {
      const page = await client.historyPage('movies', { limit: PAGE_LIMIT, cursor, signal });
      const play = page.data.find(item => item?.id === playId);
      if (play) {
        const day = displayText(play.watched_at?.local);
        const kind = {
          first_watch: t(', first watch', ', premier visionnage'),
          rewatch: t(', rewatch', ', revisionnage'),
        }[play.kind] ?? '';
        const workId = REFRACT_ID_FORMAT.test(play.movie?.ids?.refract ?? '')
          ? play.movie.ids.refract : t('unknown', 'inconnu');
        const when = day ? t(`Play on ${day}`, `Séance du ${day}`) : t('Undated play', 'Séance sans date');
        return `${describeWork(workId, play.movie)} `
          + t(`${when}${kind}, play ID ${playId}.`, `${when}${kind}, ID de séance ${playId}.`);
      }
      if (page.next_cursor === null) return unverified(t('play not found in the movie history', 'séance introuvable dans l’historique des films'));
      cursor = page.next_cursor;
    }
    return unverified(t(
      `play not found in the first ${MAX_HISTORY_PAGES} pages of the movie history`,
      `séance introuvable dans les ${MAX_HISTORY_PAGES} premières pages de l’historique des films`,
    ));
  } catch (error) {
    return unverified(unverifiedReason(error, signal, 'history:read'));
  }
}

async function approvalPrompt(client, target, signal) {
  if (target.type === 'movie_play') {
    return {
      message: `${await previewPlay(client, target.play_id, signal)} `
        + t('This movie play will be deleted. ', 'Suppression de cette séance de film. ')
        + t('If it is a rewatch, the first watch is kept. ', 'Si c’est un revisionnage, le premier visionnage est conservé. ')
        + t('The first watch can only be removed after all rewatches, including undated imports that must be removed in the app. ', 'Le premier visionnage ne peut être retiré qu’après tous les revisionnages, y compris les imports non datés à retirer dans l’application. ')
        + t('After the first watch is deleted, the movie returns to the watchlist. Do you confirm this deletion?', 'Après suppression du premier visionnage, le film revient à la liste à voir. Confirmez-vous cette suppression ?'),
      description: t('I confirm the deletion of this movie play.', 'Je confirme la suppression de cette séance de film.'),
    };
  }
  return {
    message: `${await previewWork(client, target.show_id, signal)} `
      + t(
        `Episode ${target.number} of season ${target.season} (TMDB numbering) of this show will be marked as unwatched. `,
        `L’épisode ${target.number} de la saison ${target.season} (numérotation TMDB) de cette série sera marqué non vu. `,
      )
      + t('Do you confirm this change?', 'Confirmez-vous ce changement ?'),
    description: t('I confirm that this episode should be marked as unwatched.', 'Je confirme que cet épisode doit être marqué non vu.'),
  };
}

export function createRemoveWatchRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_watch_removal',
    invalidMessage: t('Deletion requires a valid explicit approval for this watch. Call the tool again to request a new approval.', 'La suppression exige une approbation explicite valide pour ce visionnage. Relancez l’appel pour demander une nouvelle approbation.'),
    unavailableMessage: t('Deletion requires an MCP client that supports forms. Use MCP 2026-07-28 over HTTP or a compatible client over stdio.', 'La suppression exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.'),
  });

  return (server, context) => server.registerTool('remove_watch', {
    description: t('Deletes a movie play or marks an episode as unwatched (scope history:write). The server shows the target and the effects in an MCP form and requires the user’s explicit approval.', 'Supprime une séance de film ou marque un épisode non vu (scope history:write). Le serveur présente la cible et les effets dans un formulaire MCP et exige l’accord explicite de l’utilisateur.'),
    inputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, async ({ type, play_id, show_id, season, number }, { mcpReq }) => {
    const target = type === 'movie_play' ? { type, play_id } : { type, show_id, season, number };
    try {
      const { signal } = mcpReq;
      const prompt = needsPreview(mcpReq, context) ? await approvalPrompt(client, target, signal) : undefined;
      const approvalResult = approval.require(mcpReq, context, JSON.stringify(target), prompt);
      if (approvalResult) return approvalResult;

      if (type === 'movie_play') await client.removeMovieWatch(play_id, { signal });
      else await client.removeEpisodeWatch(show_id, season, number, { signal });
      return result({ data: { ...target, removed: true } });
    } catch (error) {
      return refractErrorResponse(error);
    }
  });
}
