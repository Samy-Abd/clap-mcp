# Experimental games tools

[Version française](../fr/outils/jeux.md)

Set `MCP_EXPERIMENTAL_GAMES=true` on the Clap server and restart it to expose the game reads in all profiles. On Cloudflare Workers, configure the deployment and redeploy. The preview may change or become unavailable. Clap’s exception covers the documented game routes used on this page and only the game fields or query options of shared Refract routes. [Refract Games guide](https://getrefract.app/developers/games) · [Release status](https://getrefract.app/developers/changelog#unreleased)

Writes and catalogue resolution also need `MCP_EXPERIMENTAL_GAME_WRITES=true`, a write-capable profile, and explicit approval in a trusted MCP client that renders approval forms to the user. Changes require a fresh approval per action. If the observed state changes, the write stops and a fresh preview is required. Review the exact effect in the form. Common errors include `INSUFFICIENT_SCOPE`, `INVALID_CONFIRMATION`, `MCP_PRECONDITION_CHANGED` and `RATE_LIMITED`. [Approvals](common.md#approvals)

## `get_game_library`

Read one page of games and their current playthroughs.

| Parameter | Values | Default |
| --- | --- | --- |
| `status` | `planned`, `in_progress`, `completed`, `on_hold`, or `dropped` | all statuses |
| `limit` | 1 to 200 | 50 |
| `cursor` | Opaque cursor from the previous page | first page |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_game_library","arguments":{"status":"planned","limit":25}}}
```

**Result.** `data` contains library entries. Follow `next_cursor` while `has_more` is true, keeping the same filters and page size. An invalid or mismatched cursor can return `INVALID_CURSOR`.

## `get_game_library_entry`

Read one game in the member’s library. The required `id` is its `ids.refract` from the library or search, with 1 to 64 letters, digits, hyphens, or underscores.

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_game_library_entry","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35"}}}
```

**Result.** `data` contains the game’s identifiers, title, status, ownership, dates, and current play and replay when available. `rating` appears when Refract returns it for a credential with `ratings:read`. The current play can be null. A game outside the member’s library can return `NOT_FOUND`.

## `search_games`

Find games within the member’s library. The required `query` is 1 to 512 characters with at least one non-whitespace character. It matches a substring of the title or original title, ignoring case, Latin accents, and surrounding spaces. External catalogue lookup can add entries to Refract’s catalogue and is available separately through the approval-gated resolve_game tool. [Search contract](https://getrefract.app/v1/openapi.json)

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_games","arguments":{"query":"Witcher"}}}
```

**Result.** `data` contains matching game identifiers, titles, years, and statuses when available. An empty result includes a message. If there are more than 200 matches, `truncated` is true. Upstream errors and request budget limits can interrupt the scan. [Common errors and limits](common.md)

## `get_game_playthroughs`

`history:read`. Optional `limit` (1–200, default 50) and `cursor` (first page by default). `data` contains playthroughs with game, run number, time, progress, platforms and dates. Follow `next_cursor` while `has_more` is true.

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_game_playthroughs","arguments":{"limit":25}}}
```

## `get_game_sessions`

`history:read`. Optional `limit` (1–200, default 50) and `cursor` (first page by default). `data` contains dated sessions, oldest first, with IDs, game, minutes and source. Undated time has no session. Follow `next_cursor` while `has_more` is true.

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"get_game_sessions","arguments":{"limit":25}}}
```

## `get_game_ratings`

`ratings:read`. Optional `limit` (1–200, default 50) and `cursor` (first page by default). `data` contains game ratings from 1 to 10 and their dates. Follow `next_cursor` while `has_more` is true.

```json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"get_game_ratings","arguments":{"limit":25}}}
```

## `get_list_games`

`lists:read`. Required `list_id`. Optional `limit` (1–200, default 50) and `cursor` (first page by default). `data` contains game identities, positions, notes and dates. Smart lists return `SMART_LIST_UNSUPPORTED`. Follow `next_cursor` while `has_more` is true.

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"get_list_games","arguments":{"list_id":"list_weekend"}}}
```

## `get_game_calendar`

`library:read`. Optional `start` (`YYYY-MM-DD`, today in the member’s time zone by default) and `days` (1–31, default 7). The response contains the effective `start`, `end`, `timezone`, and `data` with games and all-day release dates.

```json
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"get_game_calendar","arguments":{"days":7}}}
```

## `get_game_stats`

`history:read`. Takes no arguments. `data` contains `play_minutes`, `played`, and `finished`. Total play time includes undated time and every playthrough.

```json
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"get_game_stats","arguments":{}}}
```

## `get_game_changes`

`library:read`. Add `history:read` for playthrough and session events and `ratings:read` for rating events. With no arguments this returns a head `cursor` to capture before a full snapshot. With a `cursor`, optional `limit` is 1–500 (default 100). A page returns game-only `data`, `has_more`, and `next_cursor`. Keep the cursor even on empty pages. A `410 SYNC_RESET_REQUIRED` needs a fresh snapshot. Some ownership or replay changes require a fresh read.

```json
{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"get_game_changes","arguments":{}}}
```

## `resolve_game`

`library:read`. Required `id_type` (`steam`, `igdb`, or `rmdb`) and `id` (digits for Steam and IGDB, UUID for RMDB). `data` contains zero or one game. Resolution can add a game to Refract’s catalogue, so it requires write opt-in, a write profile, and approval. Refract can return `UNAVAILABLE` with `Retry-After`.

```json
{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"resolve_game","arguments":{"id_type":"steam","id":"292030"}}}
```

## `set_game_status`

`library:read`, `library:write`. Required `id` (`ids.refract`) and `status` (`planned`, `in_progress`, `completed`, `on_hold`, or `dropped`). `data` contains the resulting library entry. The preview shows the old status or that the game is absent, and the proposed status.

```json
{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"set_game_status","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35","status":"planned"}}}
```

## `set_game_play`

`library:read`, `history:write`. An explicit run other than the current one also needs `history:read`. Required `id` (`ids.refract`) and at least one update. Optional fields are `playtime_minutes` (total, 0–2147483647), `progress_percent` (0–100 or null), `target` (`hastily`, `normally`, `completely`), `ownership` (`owned`, `subscription`, `borrowed`, `watched`, or null), `edition_id` (RMDB UUID or null), `platform_ids` (up to 12 RMDB UUIDs), `started_on` and `finished_on` (date or null), `run_number` (1–999, current run by default) and `first_entry` (`total` by default, or `session`, requires minutes). Omitted fields keep their values. Platform IDs replace the collection. More time or progress can create a session. Setting ownership to `owned` adds a copy, and 100% progress or a finish date can finish a replay. Returns `data.play` and `data.replay_finished`.

```json
{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"set_game_play","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35","playtime_minutes":2800,"progress_percent":70}}}
```

## `log_game_session`

`library:read`, `history:write`. An explicit run other than the current one also needs `history:read`. Required `game_id` (`ids.refract`), `minutes` (1–1440), `idempotency_key` (one UUID per intended session), and exactly one of `played_on` (date) or `played_at` (RFC 3339 with `Z` or offset). Optional `platform_id` (RMDB UUID) and `run_number` (1–999, current run by default). `data` contains `result` (`logged` or `merged`), `session`, and `play`. Refract can reject future dates or a full day. This adds minutes to the existing total. Keep the same key and payload for a retry within 24 hours. After that, verify session history before sending again, since a new or expired key can add the minutes twice.

```json
{"jsonrpc":"2.0","id":14,"method":"tools/call","params":{"name":"log_game_session","arguments":{"game_id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35","minutes":95,"played_on":"2024-03-17","idempotency_key":"c1f0a1de-3b0e-4d0c-9a53-5f0f3c1d7e21"}}}
```

## `set_game_rating`

`ratings:read`, `ratings:write`. Required `id` (`ids.refract`), `value` (1–10), and explicit `visibility` (`private`, `followers`, or `public`). The preview shows the previous score and requested visibility. `data` contains the saved rating.

```json
{"jsonrpc":"2.0","id":15,"method":"tools/call","params":{"name":"set_game_rating","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35","value":8,"visibility":"private"}}}
```

## `remove_game_rating`

`ratings:read`, `ratings:write`, and Clap’s `full` profile. Required `id` (`ids.refract`). A review, if present, stays. After Refract returns `204`, `data` contains `id` and `removed: true`.

```json
{"jsonrpc":"2.0","id":16,"method":"tools/call","params":{"name":"remove_game_rating","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35"}}}
```

## `modify_list_games`

`lists:read`, `lists:write`. Required `list_id`, game `id` (`ids.refract`), and `action` (`add` or `remove`). Removal requires `full`. Approval identifies the list and the game. New games go to the end of the list. An existing game keeps its position. An add returns the list entry in `data`. A remove returns `data` with `list_id`, `id`, and `in_list: false`.

```json
{"jsonrpc":"2.0","id":17,"method":"tools/call","params":{"name":"modify_list_games","arguments":{"list_id":"list_weekend","id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35","action":"add"}}}
```

## `remove_game_from_library`

`library:read`, `library:write`, `history:write`, `ratings:write`, and Clap’s `full` profile. Required `id` (`ids.refract`). This permanently erases the status, playthroughs, sessions, rating and review. After Refract returns `204`, `data` contains `id` and `in_library: false`.

```json
{"jsonrpc":"2.0","id":18,"method":"tools/call","params":{"name":"remove_game_from_library","arguments":{"id":"5d7c1e2a-0b3f-4c8d-9e61-7a2f4b9c0d35"}}}
```

## Implementation reference

[Game tools](../../src/game-tools.js) register all three handlers through the existing access policy and server factory. [The Refract client](../../src/refract-client.js) reuses the authenticated GET, error and pagination helpers. [Output schemas](../../src/output-schemas.js) project game fields separately from movies and shows. [MCP tests](../../test/game-tools.test.js) exercise preview discovery, reads and failure paths. [Write handlers](../../src/game-writes.js) reuse single-use approval forms and check the re-read state. [Game schemas](../../src/game-schemas.js) are shared by results, write validation, and exports.
