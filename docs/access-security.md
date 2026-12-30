# Access security

[Version française](fr/securite-des-acces.md)

One instance acts for **a single Refract account**. Every authorized client uses that account. See also the [threat model](../SECURITY.md).

## Profiles

| Profile | Access |
| --- | --- |
| `read-only` | Default. Reading, synchronization and analytics. Search by external ID is refused. |
| `read-write` | Adds writes. Deletion tools are hidden. Removals through `set_watchlist` or `modify_list_items`, and clearing a description with `update_list`, are refused. |
| `full` | All tools. Actions that need approval still ask for it. |

`export_data` follows `MCP_EXPORT_DATASETS`. Without this variable, only `full` exposes it.

A tool outside the profile is hidden and calling it directly fails. A refused action in a visible tool returns `MCP_ACCESS_DENIED`. Profiles grant no scope: Refract applies the scopes of its token. Which actions ask for approval: [approvals](tools/common.md#approvals).

## Recommended scopes by profile

A `:write` scope includes the matching `:read`. Remove the scopes of the domains you do not use.

| Profile | Refract scopes |
| --- | --- |
| `read-only` | `library:read`, `history:read`, `ratings:read`, `lists:read` |
| `read-write` | `library:write`, `history:write`, `ratings:write`, `lists:write` |
| `full` | `library:write`, `history:write`, `ratings:write`, `lists:write` |

| Export dataset | Scope |
| --- | --- |
| `library`, `watchlist` | `library:read` |
| `history` | `history:read` |
| `ratings` | `ratings:read` |
| `lists`, `list_items` | `lists:read` |

## Refract scopes

| Scope | Tools |
| --- | --- |
| `library:read` | `search_library`, `get_library`, `get_library_entry`, `get_watchlist`, `get_calendar`, `get_changes`, form titles |
| `library:write` | `set_status`, `set_watchlist`, `remove_from_library` |
| `history:read` | `get_history`, `get_up_next`, `get_stats`, `get_analytics` |
| `history:write` | `log_watch`, `remove_watch`, `remove_from_library` |
| `ratings:read` | `get_library_entry`, `get_ratings` |
| `ratings:write` | `set_rating`, `remove_rating`, `remove_from_library` |
| `lists:read` | `get_lists`, `get_list_items` |
| `lists:write` | `create_list`, `update_list`, `modify_list_items`, `reorder_list`, `delete_list` |

[Refract authentication](https://getrefract.app/developers/authentication)

## HTTP client access

Three methods, which can be combined. The client sends `Authorization: Bearer <token>` with every request.

### Single token

`MCP_HTTP_TOKEN` follows `MCP_TOOL_PROFILE` and `MCP_EXPORT_DATASETS`. Generate it as follows:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

`MCP_HTTP_TOKEN_EXPIRES_AT` sets its expiry. After that date it receives `401`. Changing the token requires a restart.

### Clients file

Each client has its own token, profile and name in the audit log. The file holds only SHA-256 hashes.

```sh
node bin/clap-mcp.js token
```

The command shows the token once, with its `token_sha256`. Give the token to the client and write the hash in the file. Template: [clients.example.json](../examples/clients.example.json).

| Field | Rule |
| --- | --- |
| `name` | Required, unique, 1 to 64 characters among ASCII letters, digits, `.`, `_`, `-`. `default` is reserved. |
| `token_sha256` | Required, unique, 64 lowercase hexadecimal characters. It cannot be the hash of `MCP_HTTP_TOKEN` or of a Refract secret. |
| `profile` | Required: `read-only`, `read-write` or `full`. |
| `export_datasets` | Optional list of datasets. Absent: a `full` client follows `MCP_EXPORT_DATASETS` (all if unset), the others export nothing. `[]` disables export. |
| `expires_at` | Optional RFC 3339 date with seconds and time zone. |

Limits: 100 clients, 64 KiB. No other field is accepted. `MCP_TOOL_PROFILE` does not apply to these clients.

The file is read again on every request. Removing an entry, or moving its `expires_at` earlier, revokes access from the next request, without a restart. A running call finishes. If the file goes missing or becomes invalid, **all** its clients are refused and `mcp_http_clients_file_invalid` is written to stderr. At startup, an invalid file stops the server. Replace the file in one operation (write beside it, then rename).

### Incoming OAuth

The server validates JWTs issued by your provider. It issues no token. Set the three variables `MCP_OAUTH_ISSUER`, `MCP_OAUTH_RESOURCE` and `MCP_OAUTH_ALLOWED_SUBJECTS`.

- Discovery: the issuer's `/.well-known/oauth-authorization-server`, then `/.well-known/openid-configuration`. The `issuer` field must equal the variable.
- Token: asymmetric signature, `iss`, `aud` equal to `MCP_OAUTH_RESOURCE`, `exp` and `sub` required, at most 8192 characters, 5 seconds of clock tolerance.
- `sub` must be in the allowed list.
- Scopes, in `scope` or `scp`: `clap:read` (`read-only`), `clap:write` (`read-write`), `clap:full` (`full`). The widest wins.
- Only `clap:full` gives access to export, within `MCP_EXPORT_DATASETS`.

The server publishes its protected resource metadata at `/.well-known/oauth-protected-resource` (and `/.well-known/oauth-protected-resource/mcp`), without authentication.

| Response | Cause |
| --- | --- |
| `401` | Missing, invalid or expired token. |
| `403` | `sub` not allowed, or no `clap:*` scope. |
| `503` | Issuer or keys unreachable. |

### Repeated refusals

After five refusals from the same direct connection address within a minute, further invalid attempts receive `429` with `Retry-After`. A valid token is still accepted. Proxy headers are ignored: behind a proxy, clients can share one counter. The counter is bounded and belongs to one process; add the protections of your proxy. `mcp_http_auth_failure` events hold neither token nor address.

## OAuth to Refract

This mode replaces `REFRACT_TOKEN`. The server does not perform the initial authorization: obtain the refresh token yourself, then set:

```text
REFRACT_OAUTH_CLIENT_ID=<client-id>
REFRACT_OAUTH_REFRESH_TOKEN=<initial-refresh-token>
REFRACT_OAUTH_CLIENT_SECRET=<optional>
REFRACT_OAUTH_STATE_DIR=<absolute-persistent-path>
```

The Refract token endpoint supports `client_secret_post`. When a client secret is configured, Clap sends `client_id` and `client_secret` in the `application/x-www-form-urlencoded` request body.

The refresh token can change at every renewal. The server saves the new one in `refract-oauth.json`, encrypted with AES-256-GCM with a key derived from the **initial** token and the client ID. So keep the same value of `REFRACT_OAUTH_REFRESH_TOKEN` after the first start.

The state directory must:

- persist across restarts. Otherwise the server starts again from the initial token, already consumed, and you must authorize again;
- be restricted to its owner (`0700`, checked outside Windows) and writable;
- be shared only between trusted processes with the same configuration. A `refract-oauth.lock` lock prevents simultaneous renewals. If it remains after a crash, stop all servers and delete that directory.

### Re-authorization

When Refract answers `invalid_grant`, calls return `REFRACT_REAUTH_REQUIRED`:

1. Authorize the application again and obtain a new refresh token.
2. Stop the server.
3. Replace `REFRACT_OAUTH_REFRESH_TOKEN`.
4. Delete `refract-oauth.json`: it is encrypted with the old value.
5. Restart.

## Audit log

Enabled by default on stdio and HTTP, on stderr, one JSON line per call: tool name (or `unknown_tool`), UTC date, decision, outcome, duration. When available and safe: operation (`add` or `remove`), error code, `request_id`, target ID and, over HTTP, `client` (`default` for the single token, the `name` from the file, or `oauth:` followed by 12 characters of a hash). An invalid response may add `invalid_field`, otherwise `shape`. No other argument, result, header, token or approval state is logged. Refused, unknown and disabled calls are logged too. `MCP_AUDIT_LOG=false` turns these lines off.
