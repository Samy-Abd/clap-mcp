import { RefractError } from './refract-client.js';

export const statuses = ['in_progress', 'up_to_date', 'completed', 'planned', 'on_hold', 'dropped'];
export const media = ['movie', 'show'];
export const targets = ['movie', 'show', 'episode'];
export const actions = ['upsert', 'delete'];
export const visibilities = ['private', 'followers', 'public'];
export const movieKinds = ['first_watch', 'rewatch'];
export const rewatchScopes = ['episode', 'season', 'show'];
const changeTypes = ['library_item', 'episode_watch', 'movie_play', 'show_rewatch', 'rating'];

function known(object, key, values, optional = false) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) throw new RefractError('Invalid Refract response.', { code: 'INVALID_RESPONSE' });
  const value = object[key];
  if (value === undefined && optional) return true;
  // Leave malformed values to the normal schema validator; do not silently
  // discard them as if they were future enum members.
  if (typeof value !== 'string') throw new RefractError('Invalid Refract response.', { code: 'INVALID_RESPONSE' });
  return values.includes(value);
}

function work(value) { return known(value, 'type', media); }
function library(value) { return work(value) && known(value, 'status', statuses, true); }
function rating(value) {
  return known(value, 'target', targets) && (value?.work == null || work(value.work));
}
function expectedWork(value, type) {
  if (!work(value)) return false;
  if (value.type !== type) throw new RefractError('Invalid Refract response.', { code: 'INVALID_RESPONSE' });
  return true;
}
function movie(value) {
  return expectedWork(value?.movie, 'movie') && known(value, 'kind', movieKinds, true);
}
function episode(value) { return expectedWork(value?.show, 'show'); }

// Used before collection-specific filtering and export serialization.
export function knownReadEntry(collection, value) {
  if (collection === 'library' || collection === 'watchlist' || collection === 'search') return library(value);
  if (collection === 'movies') return movie(value);
  if (collection === 'episodes' || collection === 'up_next') {
    return episode(value) && (collection !== 'up_next' || known(value, 'status', statuses, true));
  }
  if (collection === 'ratings') return rating(value);
  if (collection === 'lists') return known(value, 'visibility', visibilities);
  if (collection === 'calendar') {
    return episode(value) && (value.air_time === null || known(value.air_time, 'kind', ['instant', 'local_clock']));
  }
  if (collection === 'changes') {
    if (!known(value, 'type', changeTypes) || !known(value, 'action', actions)) return false;
    if (value.type === 'rating' && !known(value, 'target', targets)) return false;
    if (value.item == null) return true;
    if (value.type === 'library_item') return library(value.item);
    if (value.type === 'movie_play') return movie(value.item);
    if (value.type === 'episode_watch') return episode(value.item);
    if (value.type === 'rating') return rating(value.item);
    return expectedWork(value.item.show, 'show') && known(value.item, 'scope', rewatchScopes);
  }
  return true;
}

export function compatibleLibraryDetail(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  if (typeof value.status === 'string' && !statuses.includes(value.status)) {
    const { status, ...rest } = value;
    return rest;
  }
  return value;
}
