# Browse

[Version française](../fr/outils/consultation.md)

Rules shared by all tools (results, pagination, retries, errors): [common behavior](./common.md). Error codes: [troubleshooting](../troubleshooting.md).

[`search_library`](#search_library) · [`get_library`](#get_library) · [`get_library_entry`](#get_library_entry) · [`get_watchlist`](#get_watchlist) · [`get_up_next`](#get_up_next) · [`get_calendar`](#get_calendar) · [`get_stats`](#get_stats) · [`get_analytics`](#get_analytics)

## `get_profile`

See which Refract member this connection acts for. This read-only tool takes no arguments and requires `profile:read`.

```json
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"get_profile","arguments":{}}}
```

**Result.** `data` contains the member’s ID, username, display name, avatar, bio, country, locale, time zone, profile URL, and account creation time. Refract can return null for public profile fields. When the API includes `credential.scopes`, Clap returns the scope names, including implied read scopes. Older servers can omit that block. A missing scope returns `INSUFFICIENT_SCOPE`. [Refract authentication](https://getrefract.app/developers/authentication)

## `search_library`

Find a title in your library, or turn an external identifier into a Refract identifier.

**You can ask:** “Do I have Severance in my library?” · “Find the movie with IMDb id tt0133093.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` by title, `read-write` by external identifier | `library:read` | never |

Use one of two forms. Do not mix them.

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `query` | title form | text of 1 to 512 characters, not only spaces | none |
| `id_type` | identifier form | `tmdb`, `imdb`, `tvdb` | none |
| `id` | identifier form | TMDB and TheTVDB: digits. IMDb: `tt` followed by digits. 36 characters at most. | none |
| `type` | identifier form | `movie`, `show` (`tvdb` accepts `show` only) | none |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_library","arguments":{"query":"Severance"}}}
```

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_library","arguments":{"id_type":"tvdb","id":"456","type":"show"}}}
```

**Result.** `data` holds matches with `ids`, `type`, `is_anime`, `title`, `original_title`, `year` and `status`, when available. An anime has `is_anime: true`.

```json
{"data":[{"ids":{"refract":"s_a","tmdb":95396},"type":"show","is_anime":false,"title":"Severance","year":2022,"status":"in_progress"}]}
```

**Specific to this tool.**

- The title search reads the whole library, 200 entries per page. It compares `title` and `original_title` and ignores case, Latin accents and outer spaces.
- At most 200 matches are returned. Above that, `truncated` is `true` and `message` asks for a more precise title.
- Without a match, `data` is empty and `message` suggests the identifier form.
- The identifier form calls [Refract search](https://getrefract.app/developers/search.html) and returns at most one title. It can add a missing title to the shared Refract catalog, so the tool declares `readOnlyHint: false`. It never changes your library. It is not retried on `503`.
- With the `read-only` profile, the identifier form returns `MCP_ACCESS_DENIED`.
- A result of the wrong type gives `INVALID_RESPONSE`. Use the returned `ids.refract` with `set_watchlist` or `set_status`.

## `get_library`

List, filter and sort your library.

**You can ask:** “Show my series on hold.” · “List my movies from the newest addition.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `library:read` | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `type` | no | `movie`, `show` | both |
| `status` | no | `in_progress`, `up_to_date`, `completed`, `planned`, `on_hold`, `dropped` | all |
| `anime` | no | `true` keeps anime only, `false` excludes it | no filter |
| `revisiting` | no | `true` keeps titles being rewatched. The effect of `false` is decided by Refract and is not verified. | no filter |
| `limit` | no | integer 1 to 200 | 50 |
| `cursor` | no | `next_cursor` of the previous page | first page |
| `sort_by` | no | `title`, `year`, `added_at`, `updated_at` | Refract order |
| `sort_order` | no | `asc`, `desc` (needs `sort_by`) | `asc` |

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_library","arguments":{"type":"show","anime":false,"limit":50}}}
```

**Result.** Without `sort_by`: one page, `{ data, next_cursor, has_more }`. With `sort_by`: all pages, `{ data }`. Entries carry `type`, `is_anime`, `ids`, `title`, `original_title`, `year`, `status`, `rewatch_count`, `added_at`, `updated_at`, `progress` and `revisit`.

```json
{"data":[{"type":"show","is_anime":false,"ids":{"refract":"s_a"},"title":"Example Show","status":"in_progress","progress":{"watched_episodes":2,"last_watched":{"season":1,"number":2}}}],"next_cursor":null,"has_more":false}
```

**Specific to this tool.**

- `sort_by` cannot be combined with `limit` or `cursor`.
- Sorting applies to the whole result and keeps the initial order for equal values. Titles are compared with French rules, ignoring case and accents. Years are numeric, dates include fractions of a second, and empty values come last in both directions.
- A sorted read of a large library can give `MCP_RESULT_TOO_LARGE`. Use `limit` and `cursor` without `sort_by`.
- An error during a full read returns no partial result.

## `get_library_entry`

See one title: status, progress and your rating.

**You can ask:** “Where am I in this series, and how did I rate it?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `library:read`, `ratings:read` | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `id` | yes | `ids.refract` of the title | none |

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_library_entry","arguments":{"id":"s_a"}}}
```

**Result.** `data` is the library item plus `rating`: an integer from 1 to 10, or `null` if you have not rated it.

```json
{"data":{"type":"show","ids":{"refract":"s_a"},"is_anime":true,"title":"Example Anime","status":"in_progress","progress":{"watched_episodes":2,"last_watched":{"season":1,"number":2}},"rating":null}}
```

**Specific to this tool.**

- The server reads the entry, then scans your ratings of the same type until it finds this title.
- A title that is not in your library gives `NOT_FOUND`.
- If reading the ratings fails, the whole call fails.
- An unknown status is omitted; the other fields are kept.

## `get_watchlist`

List the titles you plan to watch (status `planned`).

**You can ask:** “What is on my watchlist?” · “Which anime do I plan to watch?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `library:read` | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `type` | no | `movie`, `show` | both |
| `anime` | no | `true` keeps anime only, `false` excludes it | both |
| `limit` | no | integer 1 to 200; turns on one-page mode | 50 with `cursor` alone |
| `cursor` | no | `next_cursor`; turns on one-page mode | first page |

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"get_watchlist","arguments":{"type":"show","anime":false,"limit":50}}}
```

**Result.** Entries are library items with `status: "planned"`, in Refract order. A full read returns `{ data }`, a page also returns `next_cursor` and `has_more`.

```json
{"data":[{"type":"movie","is_anime":false,"ids":{"refract":"m_a"},"title":"Example Movie","status":"planned"}]}
```

**Specific to this tool.** An invalid cursor gives `INVALID_CURSOR`. See [pagination](./common.md#pagination).

## `get_up_next`

See the next episode of each series and anime you follow.

**You can ask:** “What is my next episode?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `history:read` | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `limit` | no | integer 1 to 50; turns on one-page mode | 20 with `cursor` alone |
| `cursor` | no | `next_cursor`; turns on one-page mode | first page |

```json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"get_up_next","arguments":{"limit":20}}}
```

**Result.** Each entry has `show`, `status`, `last_watched_at`, `next_episode`, `aired_episodes`, `remaining_episodes` and `revisit`.

```json
{"data":[{"show":{"type":"show","ids":{"refract":"s_a"},"title":"Example Show"},"status":"in_progress","next_episode":{"season":1,"number":3,"aired":true},"remaining_episodes":4}],"next_cursor":null,"has_more":false}
```

**Specific to this tool.**

- Refract orders entries by most recent watch and includes series that are in progress, up to date or being rewatched.
- `next_episode` can have `aired: false` when it is only announced. It is `null` when nothing is left and nothing is announced.
- `aired_episodes` excludes specials and is limited to the rewatch scope during a rewatch. `remaining_episodes` counts aired episodes left, with skipped episodes counted as done. `revisit` is set only when the next episode belongs to a rewatch.
- A watch logged during a read can move a series to the top and change the order between pages. Start again from the first page.

## `get_calendar`

See the episodes airing over a period.

**You can ask:** “Which episodes air next week?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `library:read` | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `start` | no | date `YYYY-MM-DD` | today in your time zone (set by Refract) |
| `days` | no | integer 1 to 31 | 7 (set by Refract) |

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"get_calendar","arguments":{"start":"2026-11-02","days":7}}}
```

**Result.** `{ start, end, timezone, data }`, in one page. Both ends of the window are included. `air_time` is `null`, an exact moment (`kind: "instant"`, `at`) or a local clock time (`kind: "local_clock"`, `time`).

```json
{"start":"2026-11-02","end":"2026-11-08","timezone":"Europe/Paris","data":[{"show":{"type":"show","is_anime":false,"ids":{"refract":"s_a","tmdb":1000,"imdb":null,"tvdb":null},"title":"Example Show","original_title":null,"year":2025},"episode":{"season":1,"number":3},"episode_tmdb_id":null,"name":"Example Episode","air_date":"2026-11-03","air_time":{"kind":"local_clock","time":"21:00"},"is_season_premiere":false,"is_season_finale":false,"is_mid_season_finale":false,"watched":false}]}
```

**Specific to this tool.** Only series and anime episodes are returned, in Refract order. An empty window returns `data: []`.

## `get_stats`

See your overall viewing statistics.

**You can ask:** “How much time have I spent watching?” · “What is my current streak?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `history:read` | never |

No parameters. Send `arguments: {}`.

```json
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"get_stats","arguments":{}}}
```

**Result.** Refract computes these figures.

| Field in `data` | Meaning |
| --- | --- |
| `watch_time` | Minutes watched, rewatches included: `total_minutes`, `shows_minutes`, `anime_minutes`, `movies_minutes` |
| `shows`, `anime` | `titles` and `episodes_watched`, for series without anime and for anime |
| `movies.watched` | Movies watched at least once |
| `streak` | `current_days` (0 after a break), `longest_days`, `active_today`, in your time zone |
| `computed_at` | Last watch time computation in UTC, or `null` |
| `refreshing` | `true` while a recent change is being counted. Call again after about a minute. |

```json
{"data":{"watch_time":{"total_minutes":5400,"shows_minutes":3000,"anime_minutes":1200,"movies_minutes":1200},"shows":{"titles":4,"episodes_watched":60},"anime":{"titles":2,"episodes_watched":48},"movies":{"watched":10},"streak":{"current_days":3,"longest_days":12,"active_today":true},"computed_at":"2026-11-02T10:00:00Z","refreshing":false}}
```

**Specific to this tool.** Game figures and unknown fields are removed. There is no pagination.

## `get_analytics`

Count your watches by day, month or year.

**You can ask:** “How many movies did I watch each month this year?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `history:read` | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `from` | no | first day included, `YYYY-MM-DD` | no lower bound |
| `to` | no | last day included, `YYYY-MM-DD`, not before `from` | no upper bound |
| `group_by` | no | `day`, `month`, `year` | `month` |
| `media_type` | no | `movie`, `show`, `anime` | all |

```json
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"get_analytics","arguments":{"from":"2026-10-25","to":"2026-10-26","group_by":"day"}}}
```

**Result.** `totals`, `undated` and each period hold `movie_first_watches`, `movie_rewatches` and `episode_first_watches`. `period` is `YYYY-MM-DD`, `YYYY-MM` or `YYYY`.

```json
{"data":{"group_by":"day","totals":{"movie_first_watches":1,"movie_rewatches":0,"episode_first_watches":2},"periods":[{"period":"2026-10-25","movie_first_watches":1,"movie_rewatches":0,"episode_first_watches":2}],"undated":{"movie_first_watches":0,"movie_rewatches":0,"episode_first_watches":0}}}
```

**Specific to this tool.**

- The server counts locally from the movie and episode history. It does not estimate watch time. `media_type: "movie"` does not read episodes and `"show"` does not read movies.
- `anime` covers anime movies and series. `movie` and `show` exclude anime.
- Days are the local day of `watched_at`, without conversion to UTC.
- Without bounds, undated watches are counted in `undated` and `totals`. With a bound, they are ignored.
- Episode rewatches are not counted: Refract gives only a counter, without dates.
- Any read error fails the whole call.
