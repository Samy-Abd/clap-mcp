import { createHash } from 'node:crypto';
import * as z from 'zod/v4';
import { describeList, describeWork, displayText, needsPreview, unverifiedWork } from './approval-preview.js';
import { findOwnedList } from './find-owned-list.js';
import { gameLibraryItemSchema, gamePlayResult, gamePlaythroughSchema, gameRatingSchema, gameSessionResult, listGameSchema } from './game-schemas.js';
import { daySchema } from './history-dates.js';
import { t } from './language.js';
import { GAME_LIBRARY_STATUSES, IDEMPOTENCY_KEY_FORMAT, REFRACT_ID_FORMAT, RefractError } from './refract-client.js';
import { createToolApproval, isApprovalContinuation } from './tool-approval.js';
import { refractErrorResponse } from './tool-response.js';

const id = z.string().regex(REFRACT_ID_FORMAT);
const uuid = z.string().regex(IDEMPOTENCY_KEY_FORMAT);
const run = z.int().min(1).max(999);
const idOnly = z.strictObject({ id });
const playInput = z.strictObject({
  id, playtime_minutes: z.int().min(0).max(2147483647).optional(),
  progress_percent: z.int().min(0).max(100).nullable().optional(),
  target: z.enum(['hastily', 'normally', 'completely']).optional(),
  ownership: z.enum(['owned', 'subscription', 'borrowed', 'watched']).nullable().optional(),
  edition_id: uuid.nullable().optional(), platform_ids: z.array(uuid).max(12).optional(),
  started_on: daySchema.nullable().optional(), finished_on: daySchema.nullable().optional(),
  run_number: run.optional(), first_entry: z.enum(['total', 'session']).optional(),
}).refine(({ id: _id, run_number, first_entry, ...fields }) => Object.keys(fields).length > 0
  && (first_entry === undefined || fields.playtime_minutes !== undefined), {
  message: 'Provide a play field to update. first_entry requires playtime_minutes.',
});
const sessionInput = z.strictObject({
  game_id: id, minutes: z.int().min(1).max(1440), played_on: daySchema.optional(),
  played_at: z.iso.datetime({ offset: true }).max(40).optional(), platform_id: uuid.optional(),
  run_number: run.optional(), idempotency_key: uuid,
}).refine(({ played_on, played_at }) => (played_on === undefined) !== (played_at === undefined), {
  message: 'Provide exactly one of played_on and played_at.',
});
const lookupInput = z.strictObject({
  id_type: z.enum(['igdb', 'steam', 'rmdb']), id: z.string().min(1).max(36),
}).refine(({ id_type, id }) => id_type === 'rmdb' ? IDEMPOTENCY_KEY_FORMAT.test(id) : /^\d+$/.test(id), {
  path: ['id'], message: 'Use a numeric Steam or IGDB ID, or an RMDB UUID.',
});

const unavailable = t(
  'This action requires an MCP client that supports user approval forms.',
  'Cette action exige un client MCP compatible avec les formulaires d’approbation utilisateur.',
);
const invalid = t(
  'This action requires valid, explicit approval for these exact arguments. Call it again to request approval.',
  'Cette action exige une approbation explicite valide pour ces arguments précis. Relancez l’appel pour demander une approbation.',
);
const description = t('I approve this exact Refract action.', 'J’approuve cette action Refract précise.');
const approvedAction = t('Do you approve this action?', 'Approuvez-vous cette action ?');

function parse(schema, item) {
  const result = schema.safeParse(item);
  if (!result.success) throw new RefractError('Refract returned invalid game data.', { code: 'INVALID_RESPONSE' });
  return result.data;
}

async function readEntry(client, id, signal, allowMissing = false) {
  try {
    return parse(gameLibraryItemSchema, await client.gameLibraryEntry(id, { signal }));
  } catch (error) {
    if (allowMissing && error instanceof RefractError && error.status === 404 && error.code === 'NOT_FOUND') return null;
    throw error;
  }
}

function gameLabel(id, game) {
  return game ? describeWork(id, game) : unverifiedWork(id, t('no title available in this preview', 'titre indisponible dans cet aperçu'));
}

async function findGameRow(client, collection, match, options) {
  for await (const page of client.gamePages(collection, options)) {
    const row = page.find(match);
    if (row !== undefined) return row;
  }
  return null;
}

async function observePlay(client, id, runNumber, signal) {
  const game = await readEntry(client, id, signal);
  if (runNumber === undefined || runNumber === game.play?.run_number) return { game, play: game.play ?? null };
  const play = await findGameRow(client, 'playthroughs',
    item => item?.game?.ids?.refract === id && item.run_number === runNumber, { signal });
  if (!play) throw new RefractError('Unknown playthrough.', { code: 'CONFLICT', detail: 'unknown_run' });
  return { game, play: parse(gamePlaythroughSchema, play) };
}

async function observeRating(client, { id }, signal) {
  const rating = await findGameRow(client, 'ratings', row => row?.game?.ids?.refract === id, { signal });
  return rating === null ? null : parse(gameRatingSchema, rating);
}

async function observeList(client, { list_id, id }, signal) {
  const list = await findOwnedList(client, list_id, signal);
  if (!list) throw new RefractError('List not found.', { code: 'NOT_FOUND' });
  if (list.is_smart) throw new RefractError('Smart lists are unsupported.', { code: 'SMART_LIST_UNSUPPORTED' });
  const row = await findGameRow(client, 'list_games', game => game?.ids?.refract === id, { listId: list_id, signal });
  return { list, game: row === null ? null : parse(listGameSchema, row) };
}

function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function result(data) {
  const output = { data };
  return { structuredContent: output, content: [{ type: 'text', text: JSON.stringify(output) }] };
}

function writeOperations(client) {
  return [
    {
      name: 'resolve_game', schema: lookupInput, destructive: false,
      help: t('Resolves a Steam, IGDB or RMDB ID (library:read). May add an entry to Refract’s catalogue.', 'Résout un identifiant Steam, IGDB ou RMDB (library:read). Peut ajouter une entrée au catalogue Refract.'),
      preview: ({ id_type, id }) => t(
        `Resolve ${id_type} ID ${id}. Refract can add the game to its catalogue.`,
        `Résoudre l’identifiant ${id_type} ${id}. Refract peut ajouter le jeu à son catalogue.`,
      ),
      execute: ({ id_type, id }, { signal }) => client.resolveGame(id_type, id, { signal }),
    },
    {
      name: 'set_game_status', schema: z.strictObject({ id, status: z.enum(GAME_LIBRARY_STATUSES) }),
      help: t('Adds a game or changes its status (library:read and library:write).', 'Ajoute un jeu ou modifie son statut (library:read et library:write).'),
      observe: ({ id }, signal) => readEntry(client, id, signal, true),
      preview: ({ id, status }, game) => gameLabel(id, game) + ' ' + (game
        ? t(`Status: ${JSON.stringify(displayText(game.status) ?? null)} → ${status}.`, `Statut : ${JSON.stringify(displayText(game.status) ?? null)} → ${status}.`)
        : t(`Add the game with status ${status}.`, `Ajouter le jeu avec le statut ${status}.`)),
      execute: ({ id, status }, options) => client.setGameStatus(id, {
        ...options, status, validate: body => body?.ids?.refract === id && body.status === status && gameLibraryItemSchema.safeParse(body).success,
      }),
    },
    {
      name: 'set_game_play', schema: playInput,
      help: t('Updates playthrough details and cumulative play time (library:read and history:write).', 'Met à jour les détails d’une partie et son temps cumulé (library:read et history:write).'),
      observe: ({ id, run_number }, signal) => observePlay(client, id, run_number, signal),
      preview({ id, run_number, first_entry, ...fields }, { game, play }) {
        const current = { ...play,
          platform_ids: play?.platforms.flatMap(platform => platform.ids),
          started_on: play?.started_on?.local, finished_on: play?.finished_on?.local,
        };
        const previous = Object.fromEntries(Object.keys(fields).map(field => [field, current[field] ?? null]));
        const run = run_number ?? play?.run_number ?? t('current', 'actuelle');
        const update = JSON.stringify({ ...fields, ...(first_entry === undefined ? {} : { first_entry }) });
        return gameLabel(id, game) + ' ' + t(
          `Run ${run}. Current fields: ${JSON.stringify(previous)}. Requested fields: ${update}. Increasing time or progress can log a session. Setting ownership to owned adds a copy. Completing or dating the finish of a replay can end it.`,
          `Partie ${run}. Champs actuels : ${JSON.stringify(previous)}. Champs demandés : ${update}. Augmenter le temps ou la progression peut enregistrer une séance. La possession owned ajoute une copie. Terminer un replay ou dater sa fin peut l’arrêter.`,
        );
      },
      execute: ({ id, ...fields }, options) => client.setGamePlay(id, fields, {
        ...options, validate: body => body?.play?.game?.ids?.refract === id
          && (fields.run_number === undefined || body.play.run_number === fields.run_number) && gamePlayResult.safeParse(body).success,
      }),
    },
    {
      name: 'log_game_session', schema: sessionInput, additive: true,
      help: t('Adds a dated session and increases the playthrough’s total (library:read and history:write).', 'Ajoute une séance datée et augmente le total de la partie (library:read et history:write).'),
      observe: ({ game_id, run_number }, signal) => observePlay(client, game_id, run_number, signal),
      preview: ({ game_id, minutes, played_on, played_at, platform_id, run_number }, { game, play }) => gameLabel(game_id, game) + ' ' + t(
        `Add ${minutes} minutes on ${played_on ?? played_at}, run ${run_number ?? play?.run_number ?? 'current'}, platform ${platform_id ?? 'unspecified'}. This increases total play time and can merge with an existing session for the day.`,
        `Ajouter ${minutes} minutes le ${played_on ?? played_at}, partie ${run_number ?? play?.run_number ?? 'actuelle'}, plateforme ${platform_id ?? 'non précisée'}. Cela augmente le temps cumulé et peut fusionner avec une séance du même jour.`,
      ),
      execute: ({ idempotency_key: idempotencyKey, ...fields }, options) => client.logGameSession(fields, {
        ...options, idempotencyKey, validate: body => body?.session?.game?.ids?.refract === fields.game_id
          && body.play?.game?.ids?.refract === fields.game_id
          && (fields.run_number === undefined || body.play.run_number === fields.run_number) && gameSessionResult.safeParse(body).success,
      }),
    },
    {
      name: 'set_game_rating', schema: z.strictObject({ id, value: z.int().min(1).max(10), visibility: z.enum(['private', 'followers', 'public']) }),
      help: t('Sets a rating and its visibility (ratings:read and ratings:write).', 'Définit une note et sa visibilité (ratings:read et ratings:write).'),
      observe: (args, signal) => observeRating(client, args, signal),
      preview: ({ id, value, visibility }, rating) => gameLabel(id, rating?.game) + ' ' + t(
        `Set the rating from ${rating?.value ?? 'unrated'} to ${value}/10 with visibility ${visibility}.`,
        `Passer de la note ${rating?.value ?? 'absente'} à ${value}/10 avec la visibilité ${visibility}.`,
      ),
      execute: ({ id, value, visibility }, options) => client.changeGameRating(id, { value, visibility }, {
        ...options, validate: body => body?.game?.ids?.refract === id && body.value === value && gameRatingSchema.safeParse(body).success,
      }),
    },
    {
      name: 'remove_game_rating', schema: idOnly, destructive: true,
      help: t('Removes a rating and keeps its review (ratings:read and ratings:write).', 'Retire une note et conserve sa critique (ratings:read et ratings:write).'),
      observe: (args, signal) => observeRating(client, args, signal),
      preview: ({ id }, rating) => gameLabel(id, rating?.game) + ' ' + t(
        `Remove the current rating (${rating?.value ?? 'none'}). Any review stays.`,
        `Retirer la note actuelle (${rating?.value ?? 'aucune'}). La critique éventuelle est conservée.`,
      ),
      async execute({ id }, options) {
        await client.changeGameRating(id, undefined, options);
        return { id, removed: true };
      },
    },
    {
      name: 'modify_list_games', schema: z.strictObject({ list_id: id, id, action: z.enum(['add', 'remove']) }),
      help: t('Adds a game to a list or removes it (lists:read and lists:write).', 'Ajoute ou retire un jeu d’une liste (lists:read et lists:write).'),
      observe: (args, signal) => observeList(client, args, signal),
      preview: ({ list_id, id, action }, { list, game }) => describeList(list_id, list) + ' ' + gameLabel(id, game) + ' '
        + (action === 'add'
          ? t(`Add the game to the end of the list if missing (visibility: ${JSON.stringify(list.visibility)}).`,
            `Ajouter le jeu à la fin de la liste s’il est absent (visibilité : ${JSON.stringify(list.visibility)}).`)
          : t('Remove the game from this list.', 'Retirer le jeu de cette liste.')),
      async execute({ list_id, id, action }, options) {
        const response = await client.changeListGame(list_id, id, action, {
          ...options, validate: action === 'add' ? body => body?.ids?.refract === id && listGameSchema.safeParse(body).success : undefined,
        });
        return action === 'add' ? response : { list_id, id, in_list: false };
      },
    },
    {
      name: 'remove_game_from_library', schema: idOnly, destructive: true,
      help: t('Permanently removes a game and its data (library:read, library:write, history:write and ratings:write).', 'Retire définitivement un jeu et ses données (library:read, library:write, history:write et ratings:write).'),
      observe: ({ id }, signal) => readEntry(client, id, signal, true),
      preview: ({ id }, game) => gameLabel(id, game) + ' ' + t(
        'Permanently remove this game’s status, playthroughs, sessions, rating and review from Refract.',
        'Effacer définitivement de Refract le statut, les parties, les séances, la note et la critique de ce jeu.',
      ),
      async execute({ id }, options) {
        await client.removeGameFromLibrary(id, options);
        return { id, in_library: false };
      },
    },
  ];
}

export function createGameWriteRegistration(client, storage) {
  const operations = writeOperations(client).map(operation => ({
    ...operation, approval: createToolApproval({ storage, key: 'confirm_' + operation.name, invalidMessage: invalid, unavailableMessage: unavailable }),
  }));
  const active = new Set();
  return (server, context) => {
    for (const { name, schema, help, observe, preview, execute, approval, destructive, additive } of operations) {
      server.registerTool(name, {
        inputSchema: schema,
        description: t('Experimental. Refract’s preview may change. Requires explicit approval. ', 'Expérimental. La préversion Refract peut changer. Approbation explicite requise. ') + help,
        annotations: { readOnlyHint: false, destructiveHint: destructive ?? !additive, idempotentHint: !additive, openWorldHint: true },
      }, async (args, { mcpReq }) => {
        const { signal } = mcpReq;
        try {
          const target = JSON.stringify(args);
          if (client.containsCredential(target)) throw new RefractError('Invalid game arguments.', { code: 'INVALID_REQUEST' });
          if (needsPreview(mcpReq, context)) {
            const current = observe ? await observe(args, signal) : null;
            return approval.require(mcpReq, context, target, {
              snapshot: fingerprint(current), message: preview(args, current) + ' ' + approvedAction, description,
            });
          }
          if (!isApprovalContinuation(mcpReq)) return approval.require(mcpReq, context, target);
          return await approval.require(mcpReq, context, target, {
            async onApproved(snapshot) {
              const key = name === 'resolve_game' ? 'catalogue:' + args.id_type + ':' + args.id : args.game_id ?? args.id;
              if (active.has(key)) throw new RefractError('A game action is already running.', { code: 'OPERATION_IN_PROGRESS' });
              active.add(key);
              try {
                const beforeRetry = observe && (async () => {
                  if (fingerprint(await observe(args, signal)) !== snapshot) {
                    throw new RefractError('Game state changed after approval.', { code: 'MCP_PRECONDITION_CHANGED' });
                  }
                  return true;
                });
                await beforeRetry?.();
                return result(await execute(args, { signal, beforeRetry }));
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
