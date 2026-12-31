import { createHash } from 'node:crypto';
import * as z from 'zod/v4';
import { describeWork, displayText, MISSING_WORK, needsPreview, previewWork, unverifiedReason, unverifiedWork } from './approval-preview.js';
import { episodeRewatchResultSchema, favoriteSchema, libraryItemSchema, previewRewatchSchema, resumePositionSchema } from './output-schemas.js';
import { clearsResumePosition, CURSOR_FORMAT, IDEMPOTENCY_KEY_FORMAT, PAGE_LIMIT, REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { createToolApproval } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';
import { t } from './language.js';

const id = z.string().regex(REFRACT_ID_FORMAT);
const season = z.int().min(0).max(10_000);
const number = z.int().min(1).max(100_000);
const target = { type: z.enum(['movie', 'episode']), id, season: season.optional(), number: number.optional() };
const validTarget = ({ type, season, number }) => type === 'episode'
  ? season !== undefined && number !== undefined : season === undefined && number === undefined;
const targetIssue = { message: 'Episode targets require season and number. Movie targets omit both.' };
const clearInput = z.strictObject(target).refine(validTarget, targetIssue);
const positionInput = z.strictObject({
  ...target, position_seconds: z.number().min(0).max(604_800), duration_seconds: z.number().positive().max(604_800),
  state: z.enum(['playing', 'paused', 'stopped']),
}).refine(validTarget, targetIssue);
const logInput = z.strictObject({
  show_id: id, season, number, watched_at: z.iso.datetime({ offset: true }).max(40).optional(),
  idempotency_key: z.string().regex(IDEMPOTENCY_KEY_FORMAT),
});
const lookupInput = z.strictObject({
  id_type: z.enum(['tmdb', 'tvdb', 'imdb']), id: z.string().min(1).max(36),
  season: season.optional(), number: number.optional(), numbering: z.enum(['tmdb', 'tvdb', 'absolute']).optional(),
}).refine(({ id_type, id }) => id_type === 'imdb' ? /^tt\d+$/.test(id) : /^\d+$/.test(id), {
  path: ['id'], message: 'Use a numeric TMDB or TheTVDB ID, or an IMDb ID beginning with tt.',
}).refine(({ season, number, numbering }) =>
  (season === undefined && number === undefined && numbering === undefined)
  || (number !== undefined && (numbering === 'absolute' || season !== undefined)), {
  path: ['number'], message: 'A show ID requires season and number, or number alone with absolute numbering.',
});

const pageFields = { limit: z.int().min(1).max(PAGE_LIMIT).optional(), cursor: z.string().regex(CURSOR_FORMAT).optional() };
const pageInput = z.strictObject(pageFields);
const favoriteInput = z.strictObject({ ...pageFields, type: z.enum(['show', 'movie']).optional() });
const idInput = z.strictObject({ id });
const lookupMissing = t('the title is unavailable for this preview', 'le titre est indisponible pour cet aperçu');
const approvalText = t('I approve this exact Refract action.', 'J’approuve cette action Refract précise.');
const needsApproval = t('Explicit approval is required for these arguments. Start again for a new preview.',
  'Une approbation explicite est requise pour ces arguments. Relancez pour obtenir un nouvel aperçu.');
const noForm = t('This action requires an MCP client that supports user approval forms.',
  'Cette action exige un client MCP compatible avec les formulaires d’approbation utilisateur.');
const previewNotice = t('Experimental. Refract’s preview API may change or become unavailable. ',
  'Expérimental. L’API en préversion de Refract peut changer ou devenir indisponible. ');

function output(data) {
  return { structuredContent: data, content: [{ type: 'text', text: JSON.stringify(data) }] };
}

function requireShape(schema, item) {
  const parsed = schema.safeParse(item);
  if (!parsed.success) throw new RefractError('Refract returned invalid media preview data.', { code: 'INVALID_RESPONSE' });
  return parsed.data;
}

async function observeRow(client, collection, match, schema, signal) {
  for await (const page of client.previewPages(collection, { signal })) {
    const row = page.find(match);
    if (row !== undefined) return requireShape(schema, row);
  }
  return null;
}

function positionMatches(row, { type, id, season, number }) {
  if (row?.type !== type) return false;
  if (type === 'movie') return row.movie?.ids?.refract === id;
  return row.show?.ids?.refract === id && row.episode?.season === season && row.episode?.number === number;
}

function targetLabel({ id, type, season, number }, row) {
  const work = row?.movie ?? row?.show;
  const title = work ? describeWork(id, work) : unverifiedWork(id, lookupMissing);
  return type === 'movie' ? title : title + ' ' + t(`Episode S${season}E${number} (TMDB).`, `Épisode S${season}E${number} (TMDB).`);
}

function oldPosition(row) {
  if (!row) return t('No saved position.', 'Aucune position enregistrée.');
  const source = displayText(row.source) ?? '?';
  const state = displayText(row.state) ?? '?';
  return t(
    `Saved position: ${row.position_seconds ?? '?'} of ${row.duration_seconds ?? '?'} seconds (${state}, source ${source}).`,
    `Position enregistrée : ${row.position_seconds ?? '?'} sur ${row.duration_seconds ?? '?'} secondes (${state}, source ${source}).`,
  );
}

async function observeShow(client, showId, signal) {
  try {
    const item = requireShape(libraryItemSchema, await client.libraryEntry(showId, { signal }));
    if (item.type !== 'show') throw new RefractError('An episode rewatch requires a show.', { code: 'INVALID_REQUEST' });
    return { label: describeWork(showId, item), revisit: item.revisit ?? null };
  } catch (error) {
    return { label: unverifiedWork(showId, unverifiedReason(error, signal, 'library:read', MISSING_WORK)) };
  }
}

function registerReads(server, client) {
  const reads = [
    ['get_favorites', 'favorites', favoriteInput, 'type', ['movie', 'show'],
      t('Reads a page of favorites (library:read).', 'Consulte une page de favoris (library:read).')],
    ['get_resume_positions', 'progress', pageInput, 'type', ['movie', 'episode'],
      t('Reads a page of resume positions (history:read).', 'Consulte une page de positions de reprise (history:read).')],
    ['get_rewatches', 'rewatches', pageInput, 'scope', ['episode', 'season', 'show'],
      t('Reads a page of episode, season and show rewatches (history:read).', 'Consulte une page de revisionnages d’épisodes, de saisons et de séries (history:read).')],
  ];
  for (const [name, collection, inputSchema, discriminator, supported, description] of reads) {
    server.registerTool(name, {
      description: previewNotice + description, inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    }, async (args, { signal }) => {
      try {
        const page = await client.previewPage(collection, { ...args, signal });
        return output({ ...page, data: page.data.filter(row => typeof row?.[discriminator] !== 'string' || supported.includes(row[discriminator])) });
      } catch (error) {
        return refractErrorResponse(error);
      }
    });
  }
}

function writes(client) {
  const favorite = ({ id }, signal) => observeRow(client, 'favorites', row => row?.ids?.refract === id, favoriteSchema, signal);
  const position = (target, signal) => observeRow(client, 'progress', row => positionMatches(row, target), resumePositionSchema, signal);
  return [
    {
      name: 'add_favorite', inputSchema: idInput, observe: favorite,
      description: t('Adds a favorite (library:read and library:write).', 'Ajoute un favori (library:read et library:write).'),
      async show({ id }, row, signal) {
        const title = row ? describeWork(id, row) : await previewWork(client, id, signal);
        return title + ' ' + (row
          ? t('Already a favorite. Its place will be preserved.', 'Déjà favori. Sa place sera conservée.')
          : t('Add this title to the end of the favorites shown on the profile.', 'Ajouter cette œuvre à la fin des favoris du profil.'));
      },
      execute: ({ id }, options) => client.changeFavorite(id, true, {
        ...options, validate: body => body?.ids?.refract === id && favoriteSchema.safeParse(body).success,
      }),
    },
    {
      name: 'remove_favorite', inputSchema: idInput, observe: favorite, destructive: true,
      description: t('Removes a favorite from the profile (library:read and library:write).', 'Retire un favori du profil (library:read et library:write).'),
      show: ({ id }, row) => (row ? describeWork(id, row) : unverifiedWork(id, lookupMissing)) + ' '
        + t('Remove this title from favorites if present.', 'Retirer cette œuvre des favoris si elle y figure.'),
      async execute({ id }, options) {
        await client.changeFavorite(id, false, options);
        return { id, favorited: false };
      },
    },
    {
      name: 'set_resume_position', inputSchema: positionInput, observe: position, destructive: true,
      description: t('Updates or clears a saved resume position (history:read and history:write).', 'Modifie ou efface une position de reprise (history:read et history:write).'),
      show: ({ position_seconds, duration_seconds, state, ...target }, row) =>
        targetLabel(target, row) + ' ' + oldPosition(row) + ' '
        + t(`Report ${position_seconds} of ${duration_seconds} seconds (${state}).`, `Signaler ${position_seconds} sur ${duration_seconds} secondes (${state}).`) + ' '
        + (clearsResumePosition(position_seconds, duration_seconds)
          ? t('At or above 90%, this clears the saved position without logging a watch.', 'À partir de 90 %, cette action efface la position sans enregistrer de visionnage.')
          : t('This updates the resume position without logging a watch.', 'Cette action met à jour la position sans enregistrer de visionnage.')),
      async execute({ position_seconds, duration_seconds, state, ...target }, options) {
        const response = await client.changeResumePosition(target, { position_seconds, duration_seconds, state }, {
          ...options, validate: body => body === undefined || (positionMatches(body, target) && resumePositionSchema.safeParse(body).success),
        });
        return response ?? { ...target, cleared: true };
      },
    },
    {
      name: 'clear_resume_position', inputSchema: clearInput, observe: position, destructive: true,
      description: t('Clears a resume position from any source (history:read and history:write).', 'Efface une position de reprise quelle que soit sa source (history:read et history:write).'),
      show: (target, row) => targetLabel(target, row) + ' ' + oldPosition(row) + ' '
        + t('Clear this resume position from Refract, regardless of its source.', 'Effacer cette position de reprise de Refract, quelle que soit sa source.'),
      async execute(target, options) {
        await client.changeResumePosition(target, undefined, options);
        return { ...target, cleared: true };
      },
    },
    {
      name: 'log_episode_rewatch', inputSchema: logInput, additive: true,
      observe: ({ show_id }, signal) => observeShow(client, show_id, signal),
      description: t('Logs an episode rewatch and may tick the active revisit (history:write).', 'Enregistre un revisionnage d’épisode et peut le cocher dans la reprise en cours (history:write).'),
      show: ({ season, number, watched_at }, { label }) => label + ' ' + t(
        `Log a rewatch of TMDB episode S${season}E${number} at ${watched_at ?? 'the time of submission'}. It can also tick the episode in the active revisit.`,
        `Enregistrer un revisionnage de l’épisode TMDB S${season}E${number} à ${watched_at ?? 'l’heure de l’envoi'}. Cette action peut aussi cocher l’épisode dans la reprise en cours.`,
      ),
      execute: ({ idempotency_key: idempotencyKey, ...payload }, options) => client.logEpisodeRewatch(payload, {
        ...options, idempotencyKey, validate(body) {
          const parsed = episodeRewatchResultSchema.safeParse(body);
          if (!parsed.success) return false;
          const row = parsed.data.rewatch;
          return row === null || (row.scope === 'episode' && row.show.ids.refract === payload.show_id
            && row.episode.season === payload.season && row.episode.number === payload.number);
        },
      }),
    },
    {
      name: 'remove_episode_rewatch', inputSchema: idInput, destructive: true,
      description: t('Removes an identified episode rewatch (history:read and history:write).', 'Retire un revisionnage d’épisode identifié (history:read et history:write).'),
      async observe({ id }, signal) {
        const row = await observeRow(client, 'rewatches', item => item?.id === id, previewRewatchSchema, signal);
        if (!row) throw new RefractError('Rewatch not found.', { code: 'NOT_FOUND' });
        if (row.scope !== 'episode') throw new RefractError('Remove a season or show rewatch in the Refract app.', { code: 'CONFLICT', detail: 'remove_in_app' });
        return row;
      },
      show: ({ id }, row) => describeWork(row.show.ids.refract, row.show) + ' ' + t(
        `Remove rewatch ID ${id} for TMDB episode S${row.episode.season}E${row.episode.number} on ${displayText(row.watched_at?.local) ?? 'an unknown date'}.`,
        `Retirer le revisionnage ID ${id} de l’épisode TMDB S${row.episode.season}E${row.episode.number} le ${displayText(row.watched_at?.local) ?? 'jour inconnu'}.`,
      ),
      async execute({ id }, options) {
        await client.removeEpisodeRewatch(id, options);
        return { id, removed: true };
      },
    },
    {
      name: 'resolve_episode', inputSchema: lookupInput,
      description: t('Resolves an external episode identifier to TMDB coordinates (library:read). Can add a title to the catalogue.',
        'Résout un identifiant externe d’épisode vers les coordonnées TMDB (library:read). Peut ajouter une œuvre au catalogue.'),
      show: ({ id_type, id, ...coordinates }) => t(
        `Resolve episode using ${id_type} ID ${id} and coordinates ${JSON.stringify(coordinates)}. Refract can add the title to its catalogue.`,
        `Résoudre l’épisode via l’identifiant ${id_type} ${id} et les coordonnées ${JSON.stringify(coordinates)}. Refract peut ajouter l’œuvre à son catalogue.`,
      ),
      execute: (args, { signal }) => client.resolveEpisode(args, { signal }),
    },
  ];
}

const signature = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function createMediaPreviewRegistration(client, storage) {
  const operations = writes(client).map(operation => ({
    ...operation, approval: createToolApproval({
      key: 'confirm_' + operation.name, storage, invalidMessage: needsApproval, unavailableMessage: noForm,
    }),
  }));
  const active = new Set();
  return (server, context) => {
    registerReads(server, client);
    for (const { name, inputSchema, description, observe, show, execute, approval, destructive, additive } of operations) {
      server.registerTool(name, {
        description: previewNotice + description + ' ' + t('Explicit approval required.', 'Approbation explicite requise.'),
        inputSchema, annotations: { readOnlyHint: false, destructiveHint: destructive ?? false, idempotentHint: !additive, openWorldHint: true },
      }, async (args, { mcpReq }) => {
        const { signal } = mcpReq;
        try {
          const target = JSON.stringify(args);
          if (client.containsCredential(target)) throw new RefractError('Invalid media preview arguments.', { code: 'INVALID_REQUEST' });
          if (needsPreview(mcpReq, context)) {
            const current = observe ? await observe(args, signal) : null;
            const message = await show(args, current, signal);
            return approval.require(mcpReq, context, target, {
              snapshot: signature(current), message: message + ' ' + t('Do you approve this action?', 'Approuvez-vous cette action ?'),
              description: approvalText,
            });
          }
          return await approval.require(mcpReq, context, target, {
            async onApproved(snapshot) {
              const key = name === 'resolve_episode' ? name + ':' + args.id_type + ':' + args.id : args.show_id ?? args.id;
              if (active.has(key)) throw new RefractError('A media preview action is already running.', { code: 'OPERATION_IN_PROGRESS' });
              active.add(key);
              try {
                const beforeRetry = observe && (async () => {
                  if (signature(await observe(args, signal)) !== snapshot) {
                    throw new RefractError('Media state changed after approval.', { code: 'MCP_PRECONDITION_CHANGED' });
                  }
                  return true;
                });
                await beforeRetry?.();
                return output({ data: await execute(args, { signal, beforeRetry }) });
              } finally {
                active.delete(key);
              }
            },
          });
        } catch (error) {
          return refractErrorResponse(error);
        }
      });
    }
  };
}
