import * as z from 'zod/v4';
import { listSchema } from './get-lists.js';
import { listItemSchema } from './get-list-items.js';
import { calendarEntrySchema } from './get-calendar.js';
import { statsSchema } from './get-stats.js';
import { profileSchema } from './get-profile.js';
import { statuses, media, targets, actions, visibilities, movieKinds, rewatchScopes } from './read-compatibility.js';

// Refract response objects are projected with z.object (unknown keys are
// stripped recursively). Older responses may omit non-identity metadata; a
// field that is present must still have its documented shape.
export const refractIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const integerSchema = z.number().int();
const nullableText = z.string().nullable().optional();
const nullableInteger = integerSchema.nullable().optional();
export const libraryStatusSchema = z.enum(statuses);
export const idsSchema = z.object({
  refract: refractIdSchema,
  tmdb: nullableInteger,
  imdb: nullableText,
  tvdb: nullableInteger,
});
export const workSchema = z.object({
  type: z.enum(media),
  ids: idsSchema,
  is_anime: z.boolean().optional(),
  title: nullableText,
  original_title: nullableText,
  year: nullableInteger,
});
export const episodeRefSchema = z.object({ season: integerSchema, number: integerSchema });
export const calendarFactSchema = z.object({ local: z.string(), tz: nullableText });
export const revisitSchema = z.object({
  run_number: integerSchema.optional(), started_at: nullableText,
  start: episodeRefSchema.nullable().optional(), end: episodeRefSchema.nullable().optional(),
  watched_episodes: integerSchema.optional(), skipped_episodes: integerSchema.optional(),
  total_episodes: nullableInteger,
});
export const libraryProgressSchema = z.object({
  watched_episodes: integerSchema.optional(),
  last_watched: episodeRefSchema.nullable().optional(),
  last_watched_at: nullableText,
});
export const libraryItemSchema = workSchema.extend({
  status: libraryStatusSchema.optional(), rewatch_count: integerSchema.optional(),
  added_at: nullableText, updated_at: nullableText,
  progress: libraryProgressSchema.nullable().optional(), revisit: revisitSchema.nullable().optional(),
});
export const searchMatchSchema = workSchema.extend({ status: libraryStatusSchema.optional() });
export const moviePlaySchema = z.object({
  id: refractIdSchema, movie: workSchema.extend({ type: z.literal('movie') }),
  kind: z.enum(movieKinds).optional(),
  watched_at: calendarFactSchema.nullable().optional(),
});
export const episodeWatchSchema = z.object({
  show: workSchema.extend({ type: z.literal('show') }), episode: episodeRefSchema,
  episode_tmdb_id: nullableInteger, watched_at: calendarFactSchema.nullable().optional(),
  rewatch_count: integerSchema.optional(), is_special: z.boolean().optional(), runtime_minutes: nullableInteger,
});
export const ratingSchema = z.object({
  target: z.enum(targets), value: z.number().int().min(1).max(10),
  work: workSchema.nullable().optional(),
  episode: z.object({
    show_tmdb_id: nullableInteger, season: nullableInteger,
    number: nullableInteger, episode_tmdb_id: nullableInteger,
  }).nullable().optional(),
  completed_on: calendarFactSchema.nullable().optional(), rated_at: nullableText, updated_at: nullableText,
}).refine(value => value.work == null || value.target === value.work.type, 'The rating target must match the title.');
export const upNextEpisodeSchema = episodeRefSchema.extend({
  episode_tmdb_id: nullableInteger, name: nullableText,
  aired: z.boolean().optional(), is_season_premiere: z.boolean().optional(),
  is_season_finale: z.boolean().optional(), is_mid_season_finale: z.boolean().optional(),
});
export const upNextItemSchema = z.object({
  show: workSchema.extend({ type: z.literal('show') }), status: libraryStatusSchema.optional(),
  next_episode: upNextEpisodeSchema.nullable().optional(), aired_episodes: integerSchema.optional(),
  remaining_episodes: integerSchema.optional(), revisit: revisitSchema.nullable().optional(),
  last_watched_at: nullableText,
});
export const dataArraySchema = item => z.object({ data: z.array(item) });

const historyItemSchema = z.discriminatedUnion('type', [
  moviePlaySchema.extend({ type: z.literal('movie_play') }),
  episodeWatchSchema.extend({ type: z.literal('episode_watch') }),
]);
export const exportRowSchemas = {
  library: libraryItemSchema,
  watchlist: libraryItemSchema.extend({ status: z.literal('planned') }),
  history: historyItemSchema,
  ratings: ratingSchema,
  lists: listSchema.extend({ visibility: z.enum(visibilities) }),
  list_items: listItemSchema,
};
const page = item => z.object({ data: z.array(item), next_cursor: z.string().nullable(), has_more: z.boolean() });
const countsSchema = z.object({ movie_first_watches: integerSchema, movie_rewatches: integerSchema, episode_first_watches: integerSchema });
const rewatchSchema = z.object({
  id: z.string(), show: workSchema.extend({ type: z.literal('show') }),
  scope: z.enum(rewatchScopes), season: nullableInteger,
  episode: episodeRefSchema.nullable().optional(), watched_at: calendarFactSchema.nullable().optional(),
});
export const favoriteSchema = workSchema.extend({ favorited_at: z.iso.datetime() });
const episodeCoordinates = z.object({ season: z.int().min(0).max(10000), number: z.int().min(1).max(100000) });
const movieRef = workSchema.extend({ type: z.literal('movie') });
const showRef = workSchema.extend({ type: z.literal('show') });
const positionFields = {
  progress_percent: z.number().min(0).max(100), position_seconds: z.int().nullable(), duration_seconds: z.int().nullable(),
  state: z.string().min(1), source: z.string().min(1), updated_at: z.iso.datetime(),
};
export const resumePositionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal('movie'), movie: movieRef, show: z.null(), episode: z.null(), ...positionFields }),
  z.object({ type: z.literal('episode'), movie: z.null(), show: showRef, episode: episodeCoordinates, ...positionFields }),
]);
export const previewRewatchSchema = rewatchSchema.extend({
  id: refractIdSchema, season: episodeCoordinates.shape.season.nullable(),
  episode: episodeCoordinates.nullable(), watched_at: calendarFactSchema.nullable(),
}).refine(row => row.scope === 'episode' ? row.episode !== null && row.season === row.episode.season
  : row.episode === null && (row.scope === 'season' ? row.season !== null : row.season === null));
export const episodeRewatchResultSchema = z.discriminatedUnion("result", [
  z.object({ result: z.literal('rewatched'), rewatch: previewRewatchSchema, revisit_ticked: z.boolean() }),
  z.object({ result: z.literal('duplicate'), rewatch: z.null(), revisit_ticked: z.boolean() }),
]);
const searchEpisodeSchema = z.object({ type: z.literal('episode'), show: showRef, episode: episodeCoordinates });
const clearedPosition = z.object({ cleared: z.literal(true), id: refractIdSchema,
  type: z.enum(['movie', 'episode']), season: episodeCoordinates.shape.season.optional(), number: episodeCoordinates.shape.number.optional() });

const changeBase = { action: z.enum(actions), changed_at: z.string() };
const change = (type, keys, item) => z.object({
  type: z.literal(type), ...changeBase, ...keys, item: item.nullable(),
}).refine(value => {
  if (value.action === 'delete') return value.item === null;
  if (value.item === null) return false;
  const item = value.item;
  if (value.type === 'library_item') return value.ids.refract === item.ids.refract;
  if (value.type === 'episode_watch') return value.show.refract === item.show.ids.refract
    && value.episode.season === item.episode.season && value.episode.number === item.episode.number;
  if (value.type === 'movie_play') return value.play_id === item.id && (value.movie === null || value.movie.refract === item.movie.ids.refract);
  if (value.type === 'show_rewatch') return value.rewatch_id === item.id && (value.show === null || value.show.refract === item.show.ids.refract);
  return value.target === item.target && (value.ids === null || item.work == null || value.ids.refract === item.work.ids.refract);
});
const changeSchema = z.union([
  change('library_item', { ids: idsSchema }, libraryItemSchema),
  change('episode_watch', { show: idsSchema, episode: episodeRefSchema }, episodeWatchSchema),
  change('movie_play', { play_id: z.string(), movie: idsSchema.nullable() }, moviePlaySchema),
  change('show_rewatch', { rewatch_id: z.string(), show: idsSchema.nullable() }, rewatchSchema),
  change('rating', { target: z.enum(targets), ids: idsSchema.nullable(),
    episode: z.object({ show_tmdb_id: nullableInteger, season: nullableInteger, number: nullableInteger }).nullable() }, ratingSchema),
]);
const mutationResult = z.object({ id: z.string(), item_id: z.string(), in_list: z.literal(false) });
const pagedOrComplete = (item) => z.object({ data: z.array(item), next_cursor: z.string().nullable().optional(), has_more: z.boolean().optional() })
  .refine(value => (value.next_cursor === undefined && value.has_more === undefined)
    || (value.next_cursor !== undefined && value.has_more !== undefined), 'Paging must provide both fields.');
// Success schemas only: the MCP SDK explicitly exempts isError and
// InputRequiredResult from outputSchema validation in both protocol eras.
export const outputSchemas = {
  get_favorites: page(favoriteSchema),
  add_favorite: z.object({ data: favoriteSchema }),
  remove_favorite: z.object({ data: z.object({ id: refractIdSchema, favorited: z.literal(false) }) }),
  get_resume_positions: page(resumePositionSchema),
  set_resume_position: z.object({ data: z.union([resumePositionSchema, clearedPosition]) }),
  clear_resume_position: z.object({ data: clearedPosition }),
  get_rewatches: page(previewRewatchSchema),
  log_episode_rewatch: z.object({ data: episodeRewatchResultSchema }),
  remove_episode_rewatch: z.object({ data: z.object({ id: refractIdSchema, removed: z.literal(true) }) }),
  resolve_episode: z.object({ data: z.array(searchEpisodeSchema).max(1) }),
  search_library: z.object({
    data: z.array(searchMatchSchema).max(200), message: z.string().optional(),
    truncated: z.literal(true).optional(),
  }),
  get_library: z.object({
    data: z.array(libraryItemSchema), next_cursor: z.string().nullable().optional(), has_more: z.boolean().optional(),
  }).refine(value => (value.next_cursor === undefined && value.has_more === undefined)
    || (value.next_cursor !== undefined && value.has_more !== undefined), 'Paging must provide both fields.'),
  get_library_entry: z.object({ data: libraryItemSchema.extend({ rating: z.number().int().min(1).max(10).nullable() }) }),
  get_history: pagedOrComplete(historyItemSchema),
  get_ratings: pagedOrComplete(ratingSchema),
  get_up_next: pagedOrComplete(upNextItemSchema),
  get_watchlist: pagedOrComplete(libraryItemSchema.extend({ status: z.literal('planned') })),
  log_watch: z.object({ data: z.union([z.object({ result: z.enum(['watched', 'rewatched', 'duplicate']), play: moviePlaySchema.nullable() }), episodeWatchSchema]) }),
  set_rating: z.object({ data: ratingSchema }),
  set_status: z.object({ data: libraryItemSchema }),
  set_watchlist: z.object({ data: z.union([libraryItemSchema, z.object({ id: z.string(), action: z.literal('remove'), on_watchlist: z.literal(false) })]) }),
  remove_from_library: z.object({ data: z.object({ id: z.string(), in_library: z.literal(false) }) }),
  remove_watch: z.object({ data: z.union([
    z.object({ type: z.literal('movie_play'), play_id: z.string(), removed: z.literal(true) }),
    z.object({ type: z.literal('episode_watch'), show_id: z.string(), season: integerSchema, number: integerSchema, removed: z.literal(true) }),
  ]) }),
  remove_rating: z.object({ data: z.object({ target: z.enum(['movie', 'show', 'episode']), id: z.string(), season: integerSchema.optional(), number: integerSchema.optional(), removed: z.literal(true) }) }),
  get_profile: z.object({ data: profileSchema }),
  get_stats: z.object({ data: statsSchema }),
  get_analytics: z.object({ data: z.object({ group_by: z.enum(['day', 'month', 'year']), totals: countsSchema, periods: z.array(countsSchema.extend({ period: z.string() })), undated: countsSchema }) }),
  get_calendar: z.object({ start: z.string(), end: z.string(), timezone: z.string(), data: z.array(calendarEntrySchema) }),
  get_lists: page(exportRowSchemas.lists),
  create_list: z.object({ data: listSchema }),
  update_list: z.object({ data: listSchema }),
  reorder_list: z.object({ data: z.object({ id: z.string(), ids: z.array(z.string()) }) }),
  delete_list: z.object({ data: z.object({ id: z.string(), deleted: z.literal(true) }) }),
  get_list_items: page(listItemSchema),
  modify_list_items: z.object({ data: z.union([listItemSchema, mutationResult]) }),
  get_changes: z.object({ cursor: z.string().optional(), data: z.array(changeSchema).optional(), next_cursor: z.string().optional(), has_more: z.boolean().optional() })
    .refine(value => value.cursor !== undefined ? value.data === undefined && value.next_cursor === undefined && value.has_more === undefined : value.data !== undefined && value.next_cursor !== undefined && value.has_more !== undefined),
  export_data: z.object({ data: z.object({ dataset: z.enum(['library', 'watchlist', 'history', 'ratings', 'lists', 'list_items']), format: z.enum(['json', 'csv']), count: integerSchema, content: z.string() }), next_cursor: z.string().nullable(), has_more: z.boolean() }),
};
