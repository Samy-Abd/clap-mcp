# Experimental media tools

[Version française](../fr/outils/preversion-media.md)

Set `MCP_EXPERIMENTAL_MEDIA=true` in the server configuration and restart to enable experimental reads. Writes and catalogue lookup additionally require `MCP_EXPERIMENTAL_MEDIA_WRITES=true`, a write-capable profile, and one-time approval in a trusted MCP client. Removals require `full`. Clap blocks a write if the observed state has changed since the preview. These Refract preview routes may change or become unavailable. [Approvals](common.md#approvals) · [Release status](https://getrefract.app/developers/changelog#unreleased)

## `get_favorites`

`library:read`. Optional `type` (`movie` or `show`, default both), `limit` (1–200, default 50), and `cursor` (first page by default). `data` contains the works and their `favorited_at` timestamps. Follow `next_cursor` while `has_more` is true, keeping the filters. Favorites are absent from the change feed, so read the whole list again to sync.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_favorites","arguments":{"type":"show","limit":25}}}
```

## `add_favorite`

`library:read` for the preview and `library:write` for the write. Required `id`, the movie or show’s `ids.refract`. `data` is the saved favorite. The work need not be watched or in the library. It is appended to the profile’s favorites if new. Refract can return `FAVORITES_CAP` once the category is full.

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"add_favorite","arguments":{"id":"s_example"}}}
```

## `remove_favorite`

`library:read`, `library:write` and the `full` profile. Required `id`, the movie or show’s `ids.refract`. This removes the favorite from the profile. A `204` returns `data` with `id` and `favorited: false`.

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"remove_favorite","arguments":{"id":"s_example"}}}
```

## `get_resume_positions`

`history:read`. Optional `limit` (1–200, default 50) and `cursor` (first page by default). `data` contains movie or episode positions, progress, state, source and update date. Follow `next_cursor` while `has_more` is true. Read all positions again to sync because they are absent from the change feed.

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_resume_positions","arguments":{"limit":25}}}
```

## `set_resume_position`

`history:read`, `history:write`. Required `type` (`movie` or `episode`) and `id` (`ids.refract` of the movie or show). Episodes require `season` (0–10,000) and `number` (1–100,000) in TMDB numbering. Movies omit them. Required `position_seconds` (0–604,800), `duration_seconds` (greater than 0 and at most 604,800), and `state` (`playing`, `paused`, or `stopped`). Seconds may be fractional. At 90% or more, Refract clears the position and Clap requires `full`. The response contains the position in `data` or the target and `cleared: true` for a `204`. This operation records no watch.

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"set_resume_position","arguments":{"type":"episode","id":"s_example","season":2,"number":4,"position_seconds":900.5,"duration_seconds":2100,"state":"paused"}}}
```

## `clear_resume_position`

`history:read`, `history:write`, and the `full` profile. Required `type` and `id`, with TMDB `season` and `number` required for an episode and omitted for a movie. Clears the position regardless of its source, including media servers. `data` contains the target and `cleared: true` after a `204`.

```json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"clear_resume_position","arguments":{"type":"movie","id":"m_example"}}}
```

## `get_rewatches`

`history:read`. Optional `limit` (1–200, default 50) and `cursor` (first page by default). `data` contains episode, season and show rewatch records and their own `id`. Follow `next_cursor` while `has_more` is true. `get_changes` already includes `show_rewatch` changes. Undated imported history may affect totals without a dated entry.

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"get_rewatches","arguments":{"limit":25}}}
```

## `log_episode_rewatch`

`history:write`. Add `library:read` to show the title and rewatch context in the form. Required `show_id` (`ids.refract`), TMDB `season` (0–10,000) and `number` (1–100,000), and `idempotency_key` (one UUID per intended rewatch). Optional `watched_at` is an RFC 3339 instant with offset or `Z`, at submission by default. Keep the same key and payload for a retry of the same rewatch. `data` contains `result` (`rewatched` or `duplicate`), `rewatch` or null, and `revisit_ticked`. A rewatch can tick the current revisit. Refract rejects an unwatched episode with `CONFLICT` and `detail: not_watched`, and deduplicates viewings within 30 minutes.

```json
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"log_episode_rewatch","arguments":{"show_id":"s_example","season":2,"number":4,"idempotency_key":"c1f0a1de-3b0e-4d0c-9a53-5f0f3c1d7e21"}}}
```

## `remove_episode_rewatch`

`history:read`, `history:write`, and the `full` profile. Required `id`, the rewatch record’s own ID from `get_rewatches`. The form identifies the episode and viewing date. Removing a season or entire-show rewatch returns `CONFLICT` with `detail: remove_in_app`. After a `204`, `data` contains `id` and `removed: true`.

```json
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"remove_episode_rewatch","arguments":{"id":"rewatch_example"}}}
```

## `resolve_episode`

`library:read`, a write-capable MCP profile and explicit approval because lookup can add a title to the catalogue. Required `id_type` (`tmdb`, `tvdb`, or `imdb`) and `id` (digits for TMDB and TheTVDB or `tt` plus digits for IMDb, at most 36 characters). For an episode ID, omit coordinates. For a show ID, provide `season` (0–10,000) and `number` (1–100,000) with optional `numbering` (`tmdb` by default, `tvdb`, or `absolute`). For absolute numbering, only `number` is required. `data` contains zero or one episode with its show’s `ids.refract` and TMDB coordinates suitable for Clap’s episode writes. Refract can return `UNAVAILABLE` with `Retry-After`.

```json
{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"resolve_episode","arguments":{"id_type":"tvdb","id":"371572","season":1,"number":3,"numbering":"tvdb"}}}
```

## Implementation reference

[Handlers and approvals](../../src/media-preview.js) · [Client and pagination](../../src/refract-client.js) · [Response schemas](../../src/output-schemas.js) · [MCP tests](../../test/media-preview.test.js)
