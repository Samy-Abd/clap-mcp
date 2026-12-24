# Troubleshooting

[Version française](fr/depannage.md)

The server speaks French: error messages, approval forms, command-line help and tool descriptions. This page quotes messages as printed and gives their meaning in English. Rely on the `code` field, which does not change with the language.

Every tool error gives `code` and `message`. Keep the `request_id` when present. If `uncertain` is `true`, **check the state in Refract before running a write again**.

## Startup failures

The server writes one message on stderr and exits. Look in the MCP client logs.

| Message (as printed) | Meaning and cause | Fix |
| --- | --- | --- |
| REFRACT_TOKEN doit être défini dans l’environnement (…) | No Refract access is configured. | Set `REFRACT_TOKEN` or the OAuth variables, in the environment of the server. |
| A valid Refract bearer token is required. | `REFRACT_TOKEN` holds a space or a non-ASCII character. This message is in English. | Paste the key again, without spaces or quotes. |
| Configuration ambiguë : REFRACT_TOKEN et … sont définis. (…) | Both authentication modes are set. | Keep one mode. |
| REFRACT_OAUTH_CLIENT_ID est requis (…)<br>REFRACT_OAUTH_REFRESH_TOKEN est requis (…)<br>REFRACT_OAUTH_CLIENT_SECRET doit contenir des caractères ASCII visibles. | An OAuth value is missing or invalid. | Fix the variable named. |
| REFRACT_OAUTH_STATE_DIR est requis et doit être un chemin absolu. | No state directory, or a relative path. | Give an absolute path. |
| REFRACT_OAUTH_STATE_DIR (…) doit être un dossier accessible à son seul propriétaire (0700). | The directory cannot be created, or others can access it. | Set its mode to `0700`, or point to a subdirectory the server creates. |
| État OAuth illisible (…) | The saved state does not match the initial refresh token or client ID. | Restore those values, or delete the file after a new authorization. |
| MCP_TOOL_PROFILE doit valoir full, read-only ou read-write. | Unknown profile. | Use one of the three values. |
| MCP_EXPORT_DATASETS accepte uniquement library, watchlist, history, ratings, lists et list_items. | Unknown dataset. | Fix the list. |
| MCP_CONFIRM_LOG_WATCH doit valoir true ou false.<br>MCP_AUDIT_LOG doit valoir true ou false. | Invalid boolean. | Write `true` or `false`, in lowercase. |
| MCP_… doit être un entier entre 1 et …. | A limit is out of bounds or not an integer. | See [execution limits](configuration.md#execution-limits). |
| MCP_SHUTDOWN_GRACE_MS doit être un entier de 0 à 9000. | Grace period out of bounds. | Use 0 to 9000. |
| MCP_APPROVAL_STATE_DIR doit être un chemin absolu privé. | Relative path. | Give an absolute path. |
| PORT doit être un entier de 0 à 65535. | Invalid port. | Fix `PORT`. |
| MCP_HTTP_HOST doit être une adresse IP ou localhost. | A host name was given. | Use an IP address or `localhost`. |
| Configurez MCP_HTTP_TOKEN, MCP_HTTP_CLIENTS_FILE ou MCP_OAUTH_ISSUER pour authentifier les clients. | HTTP has no client authentication. | Set one [method](access-security.md#http-client-access). |
| MCP_HTTP_TOKEN doit être un jeton Bearer valide d’au moins 32 caractères. | Token too short or with forbidden characters. | Generate a new one. |
| MCP_HTTP_TOKEN doit être distinct de REFRACT_TOKEN et des secrets Refract OAuth. | A Refract secret was reused. | Generate a separate token. |
| MCP_HTTP_TOKEN_EXPIRES_AT doit être une date RFC 3339 avec fuseau.<br>MCP_HTTP_TOKEN_EXPIRES_AT exige MCP_HTTP_TOKEN. | Invalid date, or a date without a token. | Write a date such as `2027-06-30T23:59:59Z`, with `MCP_HTTP_TOKEN` set. |
| MCP_HTTP_CLIENTS_FILE doit être un chemin absolu.<br>MCP_HTTP_CLIENTS_FILE est absent, illisible ou invalide. | The clients file cannot be used. | Check the path, the JSON and the [field rules](access-security.md#clients-file). |
| OAuth exige MCP_OAUTH_ISSUER, MCP_OAUTH_RESOURCE et MCP_OAUTH_ALLOWED_SUBJECTS.<br>MCP_OAUTH_ALLOWED_SUBJECTS doit contenir au moins un identifiant sub. | Incomplete OAuth configuration. | Set all three variables. |
| MCP_OAUTH_… doit être une URL https (…)<br>MCP_OAUTH_RESOURCE doit être l’URL publique exacte du point d’entrée, terminée par /mcp. | Invalid URL. | Use `https` without query or fragment; the resource ends with `/mcp`. |
| Erreur du serveur HTTP MCP. | The server cannot listen, often because the port is in use. | Change `PORT` or `MCP_HTTP_HOST`. |
| Argument inconnu : … | Unknown command-line argument. | Run `node bin/clap-mcp.js --help`. |

`Profil MCP actif : …` (active profile) and `Clap MCP HTTP listening on …` are not errors.

## Common symptoms

| Symptom | Cause | Fix |
| --- | --- | --- |
| A tool does not appear. | The default profile is `read-only`. | Set `MCP_TOOL_PROFILE`, then restart. |
| `export_data` does not appear. | No dataset is allowed. | Set `MCP_EXPORT_DATASETS`. |
| Validation error without a `code`. | Arguments do not match the tool schema. | Fix the arguments. |
| The client shows a JSON line on stderr. | This is the audit log. | Nothing to fix. See [audit log](access-security.md#audit-log). |

## HTTP statuses

| Status | Cause | Fix |
| --- | --- | --- |
| `401` | Missing, invalid or expired token, or two `Authorization` headers. | Send `Authorization: Bearer <token>`; check the expiry. |
| `403` | An `Origin` header is present; or, with OAuth, `sub` not allowed or no `clap:*` scope. | Use a non-browser client; fix the subject list or scopes. |
| `404` | Wrong path. | Use `/mcp` or `/health`. |
| `405` | `/health` or metadata called with another method than `GET` or `HEAD`. | Use `GET`. |
| `429` | Too many refused attempts from one address. | Wait for `Retry-After`; fix the token. |
| `500` | Unexpected server failure. | Retry, then report it. |
| `503` | Server stopping, or OAuth issuer or keys unreachable. | Wait; check the issuer. |

`429` is different from `RATE_LIMITED` and `MCP_RATE_LIMITED`, which are tool errors.

## Confirmations

How approvals work: [approvals](tools/common.md#approvals).

| Symptom | Cause | Fix |
| --- | --- | --- |
| `CONFIRMATION_UNAVAILABLE` | HTTP client using a 2025 protocol version. | Use MCP `2026-07-28`, or stdio. For `log_watch` only: `MCP_CONFIRM_LOG_WATCH=false`. |
| No form is shown and the write fails. | The client does not support MCP forms. | Use a client that does. |
| `INVALID_CONFIRMATION` | Approval declined, expired (10 min), already used or for other arguments. | Run the call again. |
| It fails only when hosted. | The continuation reached another process, or the server restarted. | Keep one instance; set `MCP_APPROVAL_STATE_DIR`. |
| `REFRACT_ERROR` on every approval of a tool. | Possible lock left in `MCP_APPROVAL_STATE_DIR` or corrupted file. | See [keeping approvals](tools/common.md#keeping-approvals). |

## Refract

| Code | What to do |
| --- | --- |
| `INVALID_TOKEN` | Check the token or reconnect the account. |
| `INSUFFICIENT_SCOPE` | Add the required scope, see [scopes](access-security.md#refract-scopes). |
| `NOT_FOUND` | Check the ID with a read tool. |
| `CONFLICT` | Read the resource. See the details below. |
| `INVALID_CURSOR` | Use the same arguments, or start again without a cursor. |
| `INVALID_REQUEST` | Check the parameters. |
| `WRITE_REFUSED` | The current state forbids the change. |
| `FAVORITES_CAP` | Remove a favorite before adding one. |
| `SMART_LIST_UNSUPPORTED` | Choose a regular list. |
| `IN_LIBRARY` | The title has another status or a history. Use `set_status` if that is what you want. |
| `IDEMPOTENCY_KEY_IN_USE` | The request is still running. Check the state before trying again. |
| `IDEMPOTENCY_KEY_MISMATCH` | Use a new key for a new request. |
| `IDEMPOTENCY_KEY_MISSING` | Provide `idempotency_key`. |
| `SYNC_RESET_REQUIRED` | Run a full synchronization again, then use a new cursor. |
| `RATE_LIMITED` | Wait at least `retry_after_seconds`. |
| `UNAVAILABLE`, `SERVER_ERROR`, `HTTP_ERROR` | Try again later. |

`CONFLICT` details (`detail`): `duplicate_list_name` (name taken), `ITEM_ALREADY_IN_LIST`, `stale_item_set` (read the list again), `remove_rewatches_first` (delete the rewatches first), `unlisted_rewatches` (imported rewatches without a date, to handle in Refract). Other Refract codes are passed through as received.

## Connection and responses

| Code | What to do |
| --- | --- |
| `NETWORK_ERROR` | Check the connection. No automatic retry. |
| `REQUEST_CANCELLED` | Run again if needed. |
| `INVALID_RESPONSE` | Unusable response. After a write, check the state. |
| `REFRACT_ERROR` | Unclassified error. Try again, then give the code to the administrator. |

Automatic retries: [automatic retries](tools/common.md#automatic-retries).

## Writes and approvals

| Code | What to do |
| --- | --- |
| `CONFIRMATION_UNAVAILABLE`, `INVALID_CONFIRMATION` | See [confirmations](#confirmations). |
| `STALE_ITEM_SET` | The list changed. Read it again with `get_list_items`. |
| `STALE_LIBRARY_ENTRY` | The title changed since the preview. Run again. |
| `LIST_PAGE_LIMIT` | The list is too large to verify. Change it in Refract. |
| `INVALID_LIST_METADATA` | The name or description holds a sensitive value. Remove it. |
| `MCP_PRECONDITION_CHANGED` | The state changed during the wait. Read, then try again. |
| `WRITE_OUTCOME_UNCERTAIN` | Check the state before any retry. |
| `OPERATION_IN_PROGRESS` | Wait for the identical operation to end, then check. |
| `IDEMPOTENCY_WINDOW_EXPIRED` | No more automatic recovery. Check the state. |
| `IDEMPOTENCY_CAPACITY_REACHED` | Too many uncertain writes. Check them or restart the server. |

## Limits and access

The variables are described in [configuration](configuration.md#execution-limits).

| Code | What to do |
| --- | --- |
| `MCP_ACCESS_DENIED` | Action forbidden by the [profile](access-security.md#profiles). |
| `MCP_RATE_LIMITED` | Wait before calling again. |
| `MCP_CONCURRENCY_LIMIT` | Wait for running calls to finish. |
| `MCP_UPSTREAM_QUOTA` | Wait for `retry_after_seconds`. |
| `MCP_TIME_BUDGET_EXCEEDED`, `MCP_REQUEST_BUDGET_EXCEEDED`, `MCP_UPSTREAM_BYTES_EXCEEDED` | Use `limit` and `cursor`, filters or a shorter period. |
| `MCP_RESPONSE_TOO_LARGE` | Ask for smaller pages. |
| `MCP_RESULT_TOO_LARGE` | Paginate. For `get_library`, remove `sort_by`. |
| `MCP_SHUTTING_DOWN` | The server is stopping. Reconnect after the restart. |

## Refract authentication with OAuth

| Code | What to do |
| --- | --- |
| `REFRACT_REAUTH_REQUIRED` | Follow [re-authorization](access-security.md#re-authorization). |
| `REFRACT_TOKEN_UNAVAILABLE` | Renewal failed. Try again later. |
| `REFRACT_CREDENTIALS_STATE` | Check the state directory: permissions, stranded lock, changed initial token. |

## Ask for help without leaking secrets

1. Collect the versions:

```sh
node --version
node bin/clap-mcp.js --version
git rev-parse --short HEAD
```

2. Note the operating system, the transport (stdio or HTTP), the profile and the MCP client.
3. Copy the error `code`, `message` and `request_id`, or the startup message, and the matching audit line.
4. Before posting, remove tokens, keys, `Authorization` headers, the clients file, state directory contents, personal titles, notes and local paths. Never paste your environment or client configuration as is.
5. If a secret was exposed, revoke it now. For a security flaw, follow the [security policy](../SECURITY.md) instead of a public issue.
