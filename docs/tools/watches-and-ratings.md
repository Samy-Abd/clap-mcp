# Watches and ratings

[Version française](../fr/outils/visionnages-notes.md)

Rules shared by all tools (results, approvals, pagination, retries, errors): [common behavior](./common.md). Error codes: [troubleshooting](../troubleshooting.md).

[`get_history`](#get_history) · [`log_watch`](#log_watch) · [`remove_watch`](#remove_watch) · [`get_ratings`](#get_ratings) · [`set_rating`](#set_rating) · [`remove_rating`](#remove_rating)

## `get_history`

See your movie plays and watched episodes.

**You can ask:** “What did I watch last weekend?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `history:read` | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `from` | no | first day included, `YYYY-MM-DD` | no lower bound |
| `to` | no | last day included, `YYYY-MM-DD`, not before `from` | no upper bound |
| `limit` | no | integer 1 to 200; turns on one-page mode | 50 with `cursor` alone |
| `cursor` | no | `next_cursor` returned by this tool; turns on one-page mode | first page |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_history","arguments":{"from":"2026-10-25","to":"2026-10-26","limit":50}}}
```

**Result.** Each entry has a `type`.

- `movie_play`: a movie play, first watch or rewatch. `id` is the play, `movie.ids.refract` is the movie.
- `episode_watch`: the first watch of an episode (`show.ids.refract`, `episode.season`, `episode.number`), with `rewatch_count`.

```json
{"data":[{"type":"movie_play","id":"play_a","movie":{"type":"movie","ids":{"refract":"m_a"},"title":"Example Movie"},"kind":"first_watch","watched_at":{"local":"2026-10-25T18:30:00+02:00","tz":"Europe/Paris"}}],"next_cursor":"e_","has_more":true}
```

**Specific to this tool.**

- Full read: entries are filtered and sorted locally by the local day of `watched_at`, newest first. On the same day, movie plays come before episodes. Undated entries come last when no bound is given.
- One-page mode: movie plays in Refract order, then episodes in Refract order, with no overall chronological sort. A filtered page can be empty while `has_more` is `true`.
- Dates of episode rewatches are not available: the Refract route is not [released](https://getrefract.app/developers/changelog#unreleased).
- An invalid date or a reversed range is a validation error. An unreadable watch date gives `INVALID_RESPONSE`. See [Refract dates](https://getrefract.app/developers/conventions#dates).

## `log_watch`

Record a movie play, or mark an episode as watched.

**You can ask:** “I watched this movie last night.” · “Mark episode 3 of season 1 as watched.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-write` | `history:write` (optional for the form title: `library:read`) | always by default, never with `MCP_CONFIRM_LOG_WATCH=false` |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `type` | yes | `movie` (animated movies included) or `episode` | none |
| `id` | yes | `ids.refract` of the movie, or of the series for an episode | none |
| `watched_at` | no | RFC 3339 with seconds and time zone (`Z` or `±HH:MM`), 40 characters at most | now, set by Refract |
| `season` | episodes only, then required | TMDB season 0 to 10000 (0 = specials) | none |
| `number` | episodes only, then required | TMDB number 1 to 100000 | none |
| `idempotency_key` | no, movies only | UUID | generated |

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"log_watch","arguments":{"type":"movie","id":"m_a","watched_at":"2026-10-25T18:30:00+02:00"}}}
```

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"log_watch","arguments":{"type":"episode","id":"s_a","season":0,"number":2}}}
```

**Result.** A movie returns `result` and `play`. `result` is `watched` (first time), `rewatched`, or `duplicate` when a play already exists within 30 minutes; then `play` is the existing play or `null`. An episode returns the episode watch.

```json
{"data":{"result":"watched","play":{"id":"play_a","movie":{"type":"movie","ids":{"refract":"m_a"}}}}}
```

**Specific to this tool.**

- Marking an episode can add its series to the library and updates progress, journal and statistics. An episode already watched keeps its date. Rewatching an episode is not supported: the Refract route is not [released](https://getrefract.app/developers/changelog#unreleased).
- Refract refuses a date more than one day in the future.
- Movie plays follow [idempotent writes](./common.md#idempotent-writes). Beyond 24 hours, a retry can add a second play unless it falls within the 30-minute duplicate window.
- An unknown title or episode gives `NOT_FOUND`.

## `remove_watch`

Delete a movie play, or mark an episode as not watched.

**You can ask:** “Delete the play I logged by mistake.” · “Mark that episode as not watched.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `full` | `history:write` (optional for the form title of an episode: `library:read`) | always |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `type` | yes | `movie_play` or `episode_watch` | none |
| `play_id` | `movie_play` only, then required | play identifier from `get_history` | none |
| `show_id` | `episode_watch` only, then required | `ids.refract` of the series | none |
| `season` | `episode_watch` only, then required | 0 to 10000 | none |
| `number` | `episode_watch` only, then required | 1 to 100000 | none |

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"remove_watch","arguments":{"type":"movie_play","play_id":"play_a"}}}
```

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"remove_watch","arguments":{"type":"episode_watch","show_id":"s_a","season":0,"number":2}}}
```

**Result.** The target plus `removed: true`, also when the watch was already absent.

```json
{"data":{"type":"movie_play","play_id":"play_a","removed":true}}
```

**Specific to this tool.**

- Deleting the first watch of a movie puts it back on the watchlist. While rewatches remain, Refract returns `CONFLICT` with `detail` `remove_rewatches_first`, or `unlisted_rewatches` for undated imports that you must remove in Refract.
- For a play, the form looks for it in the first 10 pages of movie history and shows its date. If it is not found, the form says so: check the identifier before you accept.
- After an error, call again and approve again.

## `get_ratings`

See your ratings of movies, series, anime and episodes.

**You can ask:** “Which movies did I rate?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `ratings:read` | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `target` | no | `movie`, `show`, `episode` | all |
| `limit` | no | integer 1 to 200; turns on one-page mode | 50 with `cursor` alone |
| `cursor` | no | `next_cursor`; turns on one-page mode | first page |

```json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"get_ratings","arguments":{"target":"movie","limit":50}}}
```

**Result.** Entries have `target`, `value` (1 to 10), `work`, `episode`, `completed_on`, `rated_at` and `updated_at`. `work` and `episode` can be `null`. Refract order is kept.

```json
{"data":[{"target":"movie","value":8,"work":{"type":"movie","ids":{"refract":"m_a"},"title":"Example Movie"},"episode":null}],"next_cursor":null,"has_more":false}
```

**Specific to this tool.** Keep the same `target` across pages. A rating outside 1 to 10 gives `INVALID_RESPONSE`.

## `set_rating`

Give or change a rating, with an explicit audience. No watch is needed first.

**You can ask:** “Rate this movie 8 out of 10, private.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-write` | `ratings:write` (optional for the form title: `library:read`) | when `visibility` is `public` or `followers` |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `target` | yes | `movie`, `show`, `episode`. For anime, use the one that matches its format. | none |
| `id` | yes | `ids.refract` of the movie or series (the series for an episode) | none |
| `value` | yes | integer 1 to 10 | none |
| `visibility` | yes | `private`, `followers`, `public` | none, so no rating becomes public by accident |
| `season` | episodes only, then required | 0 to 10000 | none |
| `number` | episodes only, then required | 1 to 100000 | none |

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"set_rating","arguments":{"target":"episode","id":"s_a","season":0,"number":2,"value":8,"visibility":"private"}}}
```

**Result.** `data` is the rating, whether it was created, changed or already identical.

```json
{"data":{"target":"episode","value":8,"work":null,"episode":{"show_tmdb_id":1000,"season":0,"number":2,"episode_tmdb_id":null},"completed_on":null}}
```

**Specific to this tool.**

- The call replaces an existing value and visibility. No idempotency key is used: repeating the call is safe. See [Refract writing](https://getrefract.app/developers/writing).
- The form shows the target, the value and the audience.
- A concurrent change gives `CONFLICT`, a refused change `WRITE_REFUSED`, an unknown target `NOT_FOUND`. A response that does not match the request gives `INVALID_RESPONSE`.

## `remove_rating`

Delete a rating. Movie and series reviews are kept.

**You can ask:** “Remove my rating of this series.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `full` | `ratings:write` (optional for the form title: `library:read`) | always |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `target` | yes | `movie`, `show`, `episode` | none |
| `id` | yes | `ids.refract` of the movie or series (the series for an episode) | none |
| `season` | episodes only, then required | 0 to 10000 | none |
| `number` | episodes only, then required | 1 to 100000 | none |

```json
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"remove_rating","arguments":{"target":"episode","id":"s_a","season":0,"number":2}}}
```

**Result.** The target plus `removed: true`, also when there was no rating.

```json
{"data":{"target":"episode","id":"s_a","season":0,"number":2,"removed":true}}
```

**Specific to this tool.** After an error, call again and approve again.
