import * as z from 'zod/v4';
import { describeWork, displayText, needsPreview, previewWork, unverifiedReason } from './approval-preview.js';
import { PAGE_LIMIT, REFRACT_ID_FORMAT } from './refract-client.js';
import { createToolApproval } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  type: z.enum(['movie_play', 'episode_watch']),
  play_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).optional()
    .describe('Identifiant de séance renvoyé par get_history pour movie_play.'),
  show_id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT).optional()
    .describe('Identifiant ids.refract de la série pour episode_watch.'),
  season: z.int().min(0).max(10000).optional().describe('Saison TMDB pour episode_watch.'),
  number: z.int().min(1).max(100000).optional().describe('Numéro TMDB dans la saison pour episode_watch.'),
}).refine(({ type, play_id, show_id, season, number }) => type === 'movie_play'
  ? play_id !== undefined && show_id === undefined && season === undefined && number === undefined
  : play_id === undefined && show_id !== undefined && season !== undefined && number !== undefined,
  { message: 'Fournissez uniquement les paramètres correspondant au type de visionnage.' },
);

function result(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

// Aucune route ne lit une séance par son identifiant : elle est cherchée dans l’historique des films.
const MAX_HISTORY_PAGES = 10;

async function previewPlay(client, playId, signal) {
  const unverified = reason => `Titre et date de séance non vérifiés (${reason}) : contrôlez l’identifiant avant d’accepter, ID de séance ${playId}.`;
  try {
    let cursor;
    for (let index = 0; index < MAX_HISTORY_PAGES; index++) {
      const page = await client.historyPage('movies', { limit: PAGE_LIMIT, cursor, signal });
      const play = page.data.find(item => item?.id === playId);
      if (play) {
        const day = displayText(play.watched_at?.local);
        const kind = { first_watch: ', premier visionnage', rewatch: ', revisionnage' }[play.kind] ?? '';
        return `${describeWork(REFRACT_ID_FORMAT.test(play.movie?.ids?.refract ?? '') ? play.movie.ids.refract : 'inconnu', play.movie)} `
          + `${day ? `Séance du ${day}` : 'Séance sans date'}${kind}, ID de séance ${playId}.`;
      }
      if (page.next_cursor === null) return unverified('séance introuvable dans l’historique des films');
      cursor = page.next_cursor;
    }
    return unverified(`séance introuvable dans les ${MAX_HISTORY_PAGES} premières pages de l’historique des films`);
  } catch (error) {
    return unverified(unverifiedReason(error, signal, 'history:read'));
  }
}

async function approvalPrompt(client, target, signal) {
  if (target.type === 'movie_play') {
    return {
      message: `${await previewPlay(client, target.play_id, signal)} Suppression de cette séance de film. `
        + 'Si c’est un revisionnage, le premier visionnage est conservé. '
        + 'Le premier visionnage ne peut être retiré qu’après tous les revisionnages, y compris les imports non datés à retirer dans l’application. '
        + 'Après suppression du premier visionnage, le film revient à la liste à voir. Confirmez-vous cette suppression ?',
      description: 'Je confirme la suppression de cette séance de film.',
    };
  }
  return {
    message: `${await previewWork(client, target.show_id, signal)} `
      + `L’épisode ${target.number} de la saison ${target.season} (numérotation TMDB) de cette série sera marqué non vu. `
      + 'Confirmez-vous ce changement ?',
    description: 'Je confirme que cet épisode doit être marqué non vu.',
  };
}

export function createRemoveWatchRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_watch_removal',
    invalidMessage: 'La suppression exige une approbation explicite valide pour ce visionnage. Relancez l’appel pour demander une nouvelle approbation.',
    unavailableMessage: 'La suppression exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.',
  });

  return (server, context) => server.registerTool('remove_watch', {
    description: 'Supprime une séance de film ou marque un épisode non vu (scope history:write). Le serveur présente la cible et les effets dans un formulaire MCP et exige l’accord explicite de l’utilisateur.',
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
