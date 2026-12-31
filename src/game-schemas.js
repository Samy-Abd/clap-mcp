import * as z from 'zod/v4';
import { REFRACT_ID_FORMAT, CHANGE_CURSOR_FORMAT, PAGE_LIMIT } from './refract-client.js';
import { daySchema } from './history-dates.js';

const refractIdSchema = z.string().regex(REFRACT_ID_FORMAT);
const nullableText = z.string().nullable().optional();
const nullableInteger = z.int().nullable().optional();
const calendarFactSchema = z.object({ local: z.string(), tz: nullableText });
const platform = z.object({
  key: z.string().nullable(), name: z.string().nullable(),
  abbreviation: z.string().nullable(), family: z.string().nullable(),
  ids: z.array(z.string()).min(1).max(12),
});

export const gameSchema = z.object({
  type: z.literal('game'),
  ids: z.object({ refract: refractIdSchema, rmdb: nullableText }),
  title: nullableText, original_title: nullableText, year: nullableInteger,
});
export const gameMatchSchema = gameSchema.extend({ status: z.string().min(1).optional() });
const gamePlaySchema = z.object({
  run_number: z.int().positive(), state: z.string().min(1),
  playtime_minutes: z.int().nonnegative(), progress_percent: z.int().min(0).max(100).nullable(),
  target: z.string().min(1), ownership: z.string().nullable(), edition_id: z.string().nullable(),
  platforms: z.array(platform).max(12),
  started_on: calendarFactSchema.nullable(), finished_on: calendarFactSchema.nullable(), updated_at: z.iso.datetime(),
});
export const gameLibraryItemSchema = gameMatchSchema.extend({
  owned: z.boolean().optional(), rating: z.int().min(1).max(10).nullable().optional(),
  replay_count: z.int().nonnegative().optional(),
  added_at: z.iso.datetime().optional(), updated_at: z.iso.datetime().optional(),
  last_played_at: z.iso.datetime().nullable().optional(),
  play: gamePlaySchema.nullable().optional(),
  replay: z.object({ run_number: z.int().positive(), started_at: z.iso.datetime() }).nullable().optional(),
});

export const gamePlaythroughSchema = gamePlaySchema.extend({ game: gameSchema });
export const gameSessionSchema = z.object({
  id: z.string().min(1), game: gameSchema, played_at: calendarFactSchema, minutes: z.int().positive(),
  source: z.string().min(1), platform: platform.nullable(), store: z.string().nullable().optional(),
});
export const gameRatingSchema = z.object({
  game: gameSchema, value: z.int().min(1).max(10), completed_on: calendarFactSchema.nullable(),
  rated_at: z.iso.datetime(), updated_at: z.iso.datetime(),
});
export const listGameSchema = gameSchema.extend({ position: z.int(), note: z.string().nullable(), added_at: z.iso.datetime() });
export const gamePlayResult = z.object({ play: gamePlaythroughSchema, replay_finished: z.boolean() });
export const gameSessionResult = z.object({ result: z.enum(['logged', 'merged']), session: gameSessionSchema, play: gamePlaythroughSchema });

const ids = gameSchema.shape.ids;
const changeFields = { action: z.enum(['upsert', 'delete']), changed_at: z.iso.datetime() };
function change(type, keys, row, matches) {
  return z.object({ type: z.literal(type), ...changeFields, ...keys, item: row.nullable() })
    .refine(event => event.action === 'delete' ? event.item === null : event.item !== null && matches(event));
}
const gameChangeSchemas = {
  game_library_item: change('game_library_item', { ids }, gameLibraryItemSchema, event => event.ids.refract === event.item.ids.refract),
  game_rating: change('game_rating', { ids }, gameRatingSchema, event => event.ids.refract === event.item.game.ids.refract),
  game_playthrough: change('game_playthrough', { game: ids, run_number: z.int().positive() }, gamePlaythroughSchema,
    event => event.game.refract === event.item.game.ids.refract && event.run_number === event.item.run_number),
  game_session: change('game_session', { game: ids.nullable(), session_id: z.string().min(1) }, gameSessionSchema,
    event => event.session_id === event.item.id && (event.game === null || event.game.refract === event.item.game.ids.refract)),
};
export const gameChangeTypes = Object.keys(gameChangeSchemas);
const syncCursor = z.string().regex(CHANGE_CURSOR_FORMAT);
const page = item => z.object({ data: z.array(item).max(PAGE_LIMIT), next_cursor: z.string().nullable(), has_more: z.boolean() });
const result = item => z.object({ data: item });
export const gameExportSchemas = {
  game_library: gameLibraryItemSchema, game_playthroughs: gamePlaythroughSchema, game_sessions: gameSessionSchema,
  game_ratings: gameRatingSchema, list_games: listGameSchema,
};
export const gameOutputSchemas = {
  get_game_library: page(gameLibraryItemSchema),
  get_game_library_entry: result(gameLibraryItemSchema),
  search_games: z.object({ data: z.array(gameMatchSchema).max(200), message: z.string().optional(), truncated: z.literal(true).optional() }),
  get_game_playthroughs: page(gamePlaythroughSchema),
  get_game_sessions: page(gameSessionSchema),
  get_game_ratings: page(gameRatingSchema),
  get_list_games: page(listGameSchema),
  get_game_calendar: z.object({ start: daySchema, end: daySchema, timezone: z.string().min(1),
    data: z.array(z.object({ game: gameSchema, release_date: daySchema })).max(5000) }),
  get_game_stats: result(z.object({ play_minutes: z.int().nonnegative(), played: z.int().nonnegative(), finished: z.int().nonnegative() })),
  get_game_changes: z.union([z.object({ cursor: syncCursor }), z.object({ data: z.array(z.union(Object.values(gameChangeSchemas))).max(500),
    next_cursor: syncCursor, has_more: z.boolean() })]),
  resolve_game: result(z.array(gameSchema).max(1)),
  set_game_status: result(gameLibraryItemSchema),
  set_game_play: result(gamePlayResult),
  log_game_session: result(gameSessionResult),
  set_game_rating: result(gameRatingSchema),
  remove_game_rating: result(z.object({ id: refractIdSchema, removed: z.literal(true) })),
  modify_list_games: result(z.union([listGameSchema, z.object({ list_id: refractIdSchema, id: refractIdSchema, in_list: z.literal(false) })])),
  remove_game_from_library: result(z.object({ id: refractIdSchema, in_library: z.literal(false) })),
};
