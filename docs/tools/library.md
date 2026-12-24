# Library

[Version française](../fr/outils/bibliotheque.md)

Rules shared by all tools (results, approvals, retries, errors): [common behavior](./common.md). Error codes: [troubleshooting](../troubleshooting.md).

[`set_status`](#set_status) · [`set_watchlist`](#set_watchlist) · [`remove_from_library`](#remove_from_library)

## `set_status`

Add a title to your library or change its status.

**You can ask:** “Put this series on hold.” · “Mark this movie as completed.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-write` | `library:write` | when `completed` targets a movie, or a title whose type is unknown |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `id` | yes | `ids.refract` of the title | none |
| `status` | yes | `in_progress`, `up_to_date` (series only), `completed`, `planned`, `on_hold`, `dropped` | none |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"set_status","arguments":{"id":"m_a","status":"planned"}}}
```

**Result.** `data` is the updated library item.

```json
{"data":{"type":"movie","ids":{"refract":"m_a"},"status":"planned"}}
```

**Specific to this tool.**

- `planned` puts the title on the watchlist. `completed` on a movie can record its first watch.
- Refract can later move a series between `in_progress`, `up_to_date` and `completed` as episodes air. See [Refract writing](https://getrefract.app/developers/writing).
- Before `completed`, the server reads the library entry. A series found there is updated directly. A movie, or a missing title, needs approval. The form says when the title is not verified.
- Setting the current status again has no effect.
- `up_to_date` on a movie is refused (`WRITE_REFUSED`). A concurrent change gives `CONFLICT`. An unknown title gives `NOT_FOUND`.

## `set_watchlist`

Add a title to the watchlist, or remove a `planned` entry.

**You can ask:** “Add Severance to my watchlist.” · “Remove this movie from my watchlist.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-write` to add, `full` to remove | `library:write` | never to add, always to remove |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `id` | yes | `ids.refract` of the title | none |
| `action` | yes | `add`, `remove` | none |

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"set_watchlist","arguments":{"id":"m_a","action":"add"}}}
```

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"set_watchlist","arguments":{"id":"m_a","action":"remove"}}}
```

**Result.** `add` returns the library item with status `planned`, whether it was created or already there. `remove` returns a confirmation.

```json
{"data":{"type":"movie","ids":{"refract":"m_a"},"status":"planned"}}
```

```json
{"data":{"id":"m_a","action":"remove","on_watchlist":false}}
```

**Specific to this tool.**

- Removing deletes the `planned` library entry. Refract refuses if the status is different, or if the title has a rating, a review or a watch (`IN_LIBRARY`). Adding a title that has another status also gives `IN_LIBRARY`: use `set_status` if that is what you want.
- Removing a title that is already absent succeeds with the same result.

## `remove_from_library`

Remove a title and everything recorded about it. This cannot be undone.

**You can ask:** “Delete this series and its history from my library.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `full` | `library:write`, `history:write`, `ratings:write` | always |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `id` | yes | `ids.refract` of the title | none |

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"remove_from_library","arguments":{"id":"m_a"}}}
```

**Result.** The same result is returned if the title was already absent.

```json
{"data":{"id":"m_a","in_library":false}}
```

**Specific to this tool.**

- It erases the status, all watches (episodes and plays), the rating and the review. See [removing in Refract](https://getrefract.app/developers/writing#removing).
- The form shows the title, the identifier and these effects. If the title is not in the library, the form says it is not verified. A missing scope or any other read error stops the call.
- The server reads the entry again after you approve, and before a retry. If it changed, you get `STALE_LIBRARY_ENTRY`: call again for a new preview. A change to the rating or review alone can go unnoticed, because the read route does not return them. Reads and the deletion are separate Refract calls.
- After an error, call again and approve again.
