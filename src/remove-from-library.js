import * as z from 'zod/v4';
import { createHash } from 'node:crypto';
import { describeWork, displayText, unverifiedWork } from './approval-preview.js';
import { t } from './language.js';
import { REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const inputSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(REFRACT_ID_FORMAT)
    .describe(t('ids.refract ID of the movie, show or anime', 'Identifiant ids.refract du film, de la série ou de l’anime')),
});

const timestamp = z.iso.datetime().max(48);
const episodeRef = z.object({ season: z.int(), number: z.int() }).nullable();
const libraryObservation = z.object({
  type: z.enum(['movie', 'show']),
  is_anime: z.boolean(),
  ids: z.object({
    refract: z.string().regex(REFRACT_ID_FORMAT),
    tmdb: z.int().nullable(),
    imdb: z.string().max(64).nullable(),
    tvdb: z.int().nullable(),
  }),
  year: z.int().nullable(),
  status: z.string().min(1).max(48),
  added_at: timestamp,
  updated_at: timestamp,
  rewatch_count: z.int(),
  progress: z.object({
    watched_episodes: z.int(),
    last_watched: episodeRef,
    last_watched_at: timestamp.nullable(),
  }).nullable(),
  revisit: z.object({
    run_number: z.int(),
    started_at: timestamp,
    start: episodeRef,
    end: episodeRef,
    watched_episodes: z.int(),
    skipped_episodes: z.int(),
    total_episodes: z.int().nullable(),
  }).nullable(),
});

const STALE_LIBRARY_ENTRY = 'STALE_LIBRARY_ENTRY';

async function observeLibraryEntry(client, id, signal) {
  let item;
  try {
    item = await client.libraryEntry(id, { signal });
  } catch (error) {
    if (error instanceof RefractError && error.status === 404 && error.code === 'NOT_FOUND') {
      return { snapshot: null };
    }
    throw error;
  }

  const observed = libraryObservation.safeParse(item);
  if (!observed.success) {
    throw new RefractError('Refract returned an invalid library entry.', { code: 'INVALID_RESPONSE' });
  }
  const title = displayText(item.title) ?? displayText(item.original_title);
  return { item, snapshot: createHash('sha256').update(JSON.stringify({ ...observed.data, title })).digest('hex') };
}

function preview(id, { item, snapshot }) {
  const work = snapshot === null
    ? unverifiedWork(id, t('title not currently in the Refract library', 'œuvre actuellement absente de la bibliothèque Refract'))
    : describeWork(id, item);
  return {
    snapshot,
    message: `${work} `
      + t('Removal from the library: ', 'Retrait de la bibliothèque : ')
      + t('this removal irreversibly erases its status, watches (including episodes and plays), rating and associated review. ', 'ce retrait efface de façon irréversible son statut, les visionnages (y compris les épisodes et séances), la note et la critique associée. ')
      + t('Do you confirm this removal?', 'Confirmez-vous ce retrait ?'),
    description: t('I confirm the removal of this title from my library and the erasure of its associated data.', 'Je confirme le retrait de cette œuvre de ma bibliothèque et l’effacement des données associées.'),
  };
}

function toolResult(output) {
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

export function createRemoveFromLibraryRegistration(client, approvalStorage) {
  const approval = createToolApproval({
    storage: approvalStorage,
    key: 'confirm_library_removal',
    invalidMessage: t('Removal requires a valid explicit approval for this title. Call the tool again to request a new approval.', 'Le retrait exige une approbation explicite valide pour cette œuvre. Relancez le retrait pour demander une nouvelle approbation.'),
    unavailableMessage: t('Removal requires an MCP client that supports forms. Use MCP 2026-07-28 over HTTP or a compatible client over stdio.', 'Le retrait exige un client MCP compatible avec les formulaires. Utilisez MCP 2026-07-28 sur HTTP ou un client compatible sur stdio.'),
  });

  return function registerRemoveFromLibrary(server, context) {
    server.registerTool('remove_from_library', {
      description: t('Permanently removes a title from the Refract library and erases the data saved about it ', 'Retire définitivement une œuvre de la bibliothèque Refract et efface les données enregistrées à son sujet ')
        + t('(scopes library:write, history:write and ratings:write). ', '(scopes library:write, history:write et ratings:write). ')
        + t('The server shows the target and the effects in an MCP form and requires the user’s explicit approval.', 'Le serveur présente la cible et les effets dans un formulaire MCP et exige l’accord explicite de l’utilisateur.'),
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    }, async ({ id }, { mcpReq }) => {
      const { signal } = mcpReq;
      try {
        if (context.era === 'legacy' && context.requestInfo) return approval.require(mcpReq, context, id);
        if (!isApprovalContinuation(mcpReq)) {
          const observation = await observeLibraryEntry(client, id, signal);
          return approval.require(mcpReq, context, id, preview(id, observation));
        }

        return await approval.require(mcpReq, context, id, {
          async onApproved(snapshot) {
            async function revalidate() {
              const current = await observeLibraryEntry(client, id, signal);
              if (current.snapshot !== snapshot) {
                throw new RefractError('Refract library entry changed after preview.', { code: STALE_LIBRARY_ENTRY });
              }
              return true;
            }

            await revalidate();
            await client.removeFromLibrary(id, { signal, beforeRetry: revalidate });
            return toolResult({ data: { id, in_library: false } });
          },
        });
      } catch (error) {
        if (error instanceof RefractError && error.code === STALE_LIBRARY_ENTRY && error.status === undefined) {
          return { isError: true, ...toolResult({
            code: STALE_LIBRARY_ENTRY,
            message: t('The observed state of this title has changed. Call the tool again to review the new preview and request a new approval.', 'L’état observé de cette œuvre a changé. Relancez le retrait pour examiner le nouvel aperçu et demander une nouvelle approbation.'),
          }) };
        }
        return refractErrorResponse(error);
      }
    });
  };
}
