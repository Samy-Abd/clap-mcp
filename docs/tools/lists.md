# Lists

[Version française](../fr/outils/listes.md)

Rules shared by all tools (results, approvals, pagination, retries, errors): [common behavior](./common.md). Error codes: [troubleshooting](../troubleshooting.md).

[`get_lists`](#get_lists) · [`get_list_items`](#get_list_items) · [`create_list`](#create_list) · [`update_list`](#update_list) · [`modify_list_items`](#modify_list_items) · [`reorder_list`](#reorder_list) · [`delete_list`](#delete_list)

## `get_lists`

See your lists and their details, smart lists included.

**You can ask:** “Which lists do I have?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `lists:read` | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `limit` | no | integer 1 to 10000, reduced to 200 | 50 |
| `cursor` | no | `next_cursor`, 1 to 512 characters | first page |

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_lists","arguments":{"limit":2}}}
```

**Result.** One page. Each list has `id`, `name`, `description`, `visibility`, `is_smart`, `item_count`, `url`, `created_at` and `updated_at`. `description` and `url` can be `null`.

```json
{"data":[{"id":"list_weekend","name":"Weekend","description":null,"visibility":"private","is_smart":false,"item_count":2,"url":null,"created_at":"2026-10-01T10:00:00Z","updated_at":"2026-10-02T10:00:00Z"}],"next_cursor":null,"has_more":false}
```

**Specific to this tool.** Keep the same `limit` across pages. An invalid cursor gives `INVALID_CURSOR`. See the [Refract changelog](https://getrefract.app/developers/changelog#2026-10-29).

## `get_list_items`

See the movies, series and anime of one list, in list order.

**You can ask:** “What is in my Weekend list?”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-only` | `lists:read` | never |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `id` | yes | list `id` from `get_lists` | none |
| `limit` | no | integer 1 to 10000, reduced to 200 | 50 |
| `cursor` | no | `next_cursor`, 1 to 512 characters | first page |

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_list_items","arguments":{"id":"list_weekend"}}}
```

**Result.** One page. Each entry has `type`, `is_anime`, `ids`, `title`, `original_title`, `year`, `position`, `note` and `added_at`. External identifiers, titles, year and note can be `null`.

```json
{"data":[{"type":"movie","is_anime":false,"ids":{"refract":"m_a","tmdb":100,"imdb":null,"tvdb":null},"title":"Example Movie","original_title":null,"year":2024,"position":1,"note":null,"added_at":"2026-10-01T10:00:00Z"}],"next_cursor":null,"has_more":false}
```

**Specific to this tool.** Games are left out. A list that is not yours or does not exist gives `NOT_FOUND`. A smart list gives `SMART_LIST_UNSUPPORTED`.

## `create_list`

Create an empty list.

**You can ask:** “Create a private list called Weekend.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-write` | `lists:write` | when `visibility` is `public` or `followers` |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `name` | yes | 1 to 200 Unicode characters, unique among your lists | none |
| `description` | no | 0 to 2000 Unicode characters, or `null` | none |
| `visibility` | no | `private`, `followers`, `public` | `private` (set by Refract) |
| `idempotency_key` | no | UUID | generated |

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"create_list","arguments":{"name":"Weekend","description":"Movies and series to watch","visibility":"followers"}}}
```

**Result.** `data` is the new list. Its `id` is a list identifier, not a title identifier.

```json
{"data":{"id":"list_weekend","name":"Weekend","description":"Movies and series to watch","visibility":"followers","is_smart":false,"item_count":0,"url":null,"created_at":"2026-10-01T10:00:00Z","updated_at":"2026-10-01T10:00:00Z"}}
```

**Specific to this tool.**

- The form shows the name, the description and the audience.
- A shared name or description that contains the Refract token or your idempotency key is refused with `INVALID_LIST_METADATA`.
- A name already used gives `CONFLICT` with `detail` `duplicate_list_name`.
- Retries follow [idempotent writes](./common.md#idempotent-writes).

## `update_list`

Change the name, description or visibility of a list.

**You can ask:** “Rename this list.” · “Make my Weekend list visible to my followers.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-write`; `full` to clear the description | `lists:write` | when sharing (`public`, `followers`) or clearing the description |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `id` | yes | list `id` from `get_lists` | none |
| `name` | no | 1 to 200 Unicode characters, unique | unchanged |
| `description` | no | 0 to 2000 characters; `null` clears it | unchanged |
| `visibility` | no | `private`, `followers`, `public` | unchanged |

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"update_list","arguments":{"id":"list_weekend","description":null,"visibility":"followers"}}}
```

**Result.** `data` is the updated list.

```json
{"data":{"id":"list_weekend","name":"Weekend","description":null,"visibility":"followers","is_smart":false,"item_count":2,"url":null,"created_at":"2026-10-01T10:00:00Z","updated_at":"2026-10-03T10:00:00Z"}}
```

**Specific to this tool.**

- Omitted fields stay as they are. A call with only `id` sends an empty change.
- The form shows the current name and the changed fields. Sharing makes the existing content visible to that audience.
- With `read-write`, `description: null` returns `MCP_ACCESS_DENIED`.
- Common errors: `NOT_FOUND`, `CONFLICT` (`duplicate_list_name`), `WRITE_REFUSED`, `INVALID_LIST_METADATA` (a value contains the Refract token).

## `modify_list_items`

Add a title to a list, or take it out.

**You can ask:** “Add this movie to my Weekend list.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-write` to add, `full` to remove | `lists:write` (optional for the form title: `library:read`) | always to remove; to add when the list is not verified as private |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `id` | yes | list `id` | none |
| `item_id` | yes | `ids.refract` of the title | none |
| `action` | yes | `add`, `remove` | none |

```json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"modify_list_items","arguments":{"id":"list_weekend","item_id":"m_a","action":"add"}}}
```

```json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"modify_list_items","arguments":{"id":"list_weekend","item_id":"m_a","action":"remove"}}}
```

**Result.** `add` returns the list entry. `remove` returns a confirmation, also when the entry was already absent.

```json
{"data":{"type":"movie","is_anime":false,"ids":{"refract":"m_a","tmdb":100,"imdb":null,"tvdb":null},"title":"Example Movie","original_title":null,"year":2024,"position":1,"note":null,"added_at":"2026-10-01T10:00:00Z"}}
```

```json
{"data":{"id":"list_weekend","item_id":"m_a","in_list":false}}
```

**Specific to this tool.**

- Before adding, the server looks for the list in the first 5 pages of 200 lists. A verified private list is written directly. A shared list, or one whose visibility stays unknown, needs approval. A read error stops the call before the write.
- Adding puts the title at the end, or keeps its position if it is already there. The visibility can change between the check and the write.
- A direct add is retried after `429` only if the list is still private.
- Removing affects the list entry only, not your library.
- Common errors: `NOT_FOUND`, `CONFLICT` (`ITEM_ALREADY_IN_LIST`, another edition of the title is there), `SMART_LIST_UNSUPPORTED`.

## `reorder_list`

Set the full order of a list.

**You can ask:** “Sort my Weekend list with the series first.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `read-write` | `lists:write` | when the list is not verified as private, or after a stale-item conflict |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `id` | yes | list `id` | none |
| `ids` | yes | 1 to 20000 unique `ids.refract`: the whole set from `get_list_items`, in the new order | none |

```json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"reorder_list","arguments":{"id":"list_weekend","ids":["s_a","m_a"]}}}
```

**Result.** The list identifier and the order that was sent.

```json
{"data":{"id":"list_weekend","ids":["s_a","m_a"]}}
```

**Specific to this tool.**

- Read every page of `get_list_items` first. Play and rewatch identifiers do not work. Entries that `get_list_items` does not show (games) keep their relative order after the titles.
- The form shows the list name, the number of titles and the first five titles of the new order, searched in at most 5 pages of the list.
- After `CONFLICT` with `detail` `stale_item_set`, read the list again and rebuild the order. From then on the server checks the whole set before and after a new approval, even for a private list. A difference gives `STALE_ITEM_SET` and nothing is written. A list of more than 128 pages gives `LIST_PAGE_LIMIT`. A large list can also exceed the call budgets.
- These checks are not atomic with the write, so Refract can report a new conflict.
- Conflicts are remembered for up to 256 lists; beyond that, every list gets the strict checks until restart. See [keeping approvals](./common.md#keeping-approvals).
- After `429`, the guards are checked again before the single retry; a list that became shared is not written.
- Other errors: `SMART_LIST_UNSUPPORTED`, `WRITE_REFUSED`, `NOT_FOUND`.

## `delete_list`

Delete a list and all its entries.

**You can ask:** “Delete my Weekend list.”

| Minimum profile | Refract scopes | Approval |
| --- | --- | --- |
| `full` | `lists:write` | always |

| Parameter | Required | Values | Default |
| --- | --- | --- | --- |
| `id` | yes | list `id` from `get_lists` | none |

```json
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"delete_list","arguments":{"id":"list_weekend"}}}
```

**Result.** The same result is returned if the list was already absent.

```json
{"data":{"id":"list_weekend","deleted":true}}
```

**Specific to this tool.**

- The form shows the name and number of entries if the list is found in the first 5 pages of lists. Otherwise it says the name is not verified, even after a Refract read error (only a cancellation stops the call). The number can change before deletion.
- The titles stay in your library.
- After an error, call again and approve again.
