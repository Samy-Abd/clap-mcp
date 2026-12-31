# Sync and export

[Version française](../fr/outils/synchronisation-export.md)

Rules shared by all tools (results, pagination, retries, errors): [common behavior](./common.md). Error codes: [troubleshooting](../troubleshooting.md).

[`get_changes`](#get_changes) · [`export_data`](#export_data)

## `get_changes`

Keep a local copy of your library, watches and ratings up to date.

**You can ask:** “What changed since my last sync?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `library:read`; add `history:read` for plays and rewatches, `ratings:read` for ratings | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `cursor` | no | 1 to 200 characters (`A-Z a-z 0-9 _ -`): `cursor` from the first call, then `next_cursor` | none: returns the current cursor |
| `limit` | no, needs `cursor` | integer 1 to 10000, reduced to 500 | 100 |

Call it with no arguments first, and keep the cursor before you load your full copy.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_changes","arguments":{}}}
```

```json
{"cursor":"head_cursor"}
```

Then call it with that cursor.

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_changes","arguments":{"cursor":"head_cursor"}}}
```

**Result.** One page in chronological order: `{ data, next_cursor, has_more }`. Types: `library_item`, `episode_watch`, `movie_play`, `show_rewatch`, `rating`.

```json
{"data":[{"type":"library_item","action":"delete","changed_at":"2026-10-28T10:00:00Z","ids":{"refract":"m_a"},"item":null}],"next_cursor":"next_cursor_1","has_more":false}
```

**Specific to this tool.**

- Apply each change so that applying it twice is harmless. `upsert`: replace your local entry with `item`. `delete`: remove the entry named by the identifiers (`item` is `null`).
- Always store `next_cursor`, even if `data` is empty. Continue while `has_more` is `true`; otherwise use it next time.
- `410` gives `SYNC_RESET_REQUIRED` with `full_sync_required: true`: get a new cursor with no arguments and reload everything.
- Games, lists and unknown change types are excluded.
- A modified cursor gives `INVALID_CURSOR`. The feed can be unavailable (`UNAVAILABLE`). See the [Refract sync guide](https://getrefract.app/developers/sync.html).

## `export_data`

Export a collection as JSON or CSV, page by page. The server writes no file: your client receives and assembles the content.

**You can ask:** “Export my library as CSV.” · “Give me my 2026 history as JSON.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` with `MCP_EXPORT_DATASETS`; `full` allows all datasets | depends on `dataset`, see below | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `dataset` | no | `library`, `watchlist`, `history`, `ratings`, `lists`, `list_items` | `library` |
| `format` | no | `json`, `csv` | `json` |
| `list_id` | for `list_items` and `list_games`, refused otherwise | list `id` | none |
| `limit` | no | rows per page, integer 1 to 2000 | 500 |
| `cursor` | no | `next_cursor` of the previous page, 2048 characters at most | first page |
| `from`, `to` | no, `history` only | days `YYYY-MM-DD`, included, `from` not after `to` | no bound |

| Dataset | Refract scope | CSV columns |
| --- | --- | --- |
| `library` | `library:read` | type, is_anime, ids, title, original_title, year, status, rewatch_count, added_at, updated_at, progress, revisit |
| `watchlist` | `library:read` | same as `library` |
| `history` | `history:read` | type, id, movie, kind, show, episode, episode_tmdb_id, watched_at, rewatch_count, is_special, runtime_minutes |
| `ratings` | `ratings:read` | target, value, work, episode, completed_on, rated_at, updated_at |
| `lists` | `lists:read` | id, name, description, visibility, is_smart, item_count, url, created_at, updated_at |
| `list_items` | `lists:read` | type, is_anime, ids, title, original_title, year, position, note, added_at |

Experimental datasets `game_library` (`library:read`), `game_playthroughs` and `game_sessions` (`history:read`), `game_ratings` (`ratings:read`), and `list_games` (`lists:read`) require `MCP_EXPERIMENTAL_GAMES=true` and explicit dataset permission. The `full` profile alone leaves these exports disabled.

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"export_data","arguments":{"dataset":"lists","format":"csv"}}}
```

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"export_data","arguments":{"dataset":"list_items","list_id":"list_weekend"}}}
```

**Result.** `content` is a string holding a JSON array or a CSV. The text content holds the same string. While `has_more` is `true`, a second text block holds `{"has_more":true,"next_cursor":"..."}`.

```json
{"data":{"dataset":"lists","format":"csv","count":1,"content":"id,name,description,visibility,is_smart,item_count,url,created_at,updated_at\r\nlist_weekend,Weekend,,private,false,2,,2026-10-01T10:00:00Z,2026-10-02T10:00:00Z"},"next_cursor":null,"has_more":false}
```

**Specific to this tool.**

- Without `MCP_EXPORT_DATASETS`, the tool is hidden with `read-only` and `read-write`. A dataset that is not listed gives `MCP_ACCESS_DENIED`.
- CSV uses CRLF without a final line break. Nested objects are written as JSON. Cells with a comma, quote or line break are quoted, with quotes doubled. An apostrophe is added before text that a spreadsheet could read as a formula. Empty and `null` give an empty cell. Check the result in your spreadsheet.
- History has `movie_play` then `episode_watch` rows, each in Refract order. `from` and `to` use the local day of `watched_at`; undated entries are then left out. The watchlist holds `planned` entries.
- A page can have fewer than `limit` rows, or none, while `has_more` is `true`. It stops at `limit`, at about 900 KiB of result (or 90% of `MCP_MAX_RESULT_BYTES` if smaller), or after 20 Refract pages.
- Call again with `cursor` and the same `dataset`, `format`, `list_id`, `from` and `to`. A changed cursor or different arguments give `INVALID_CURSOR`.
- To assemble JSON, concatenate the arrays. To assemble CSV, keep the header of the first page, drop the first line of the others and join with CRLF. A page without rows holds only the header.
- Data can change between pages: the assembled file is not a snapshot. If a page fails, the pages you already have are incomplete as an export.
- Common errors: `INSUFFICIENT_SCOPE`, `NOT_FOUND`, `SMART_LIST_UNSUPPORTED`, `INVALID_RESPONSE`. With `MCP_MAX_RESULT_BYTES` set low, a page can give `MCP_RESULT_TOO_LARGE`: reduce `limit`.
