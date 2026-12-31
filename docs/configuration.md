# Configuration

[Version française](fr/configuration.md)

Set every variable in the environment of the process. The server does not load a `.env` file. An invalid value stops the server at startup, with a message on stderr (see [troubleshooting](troubleshooting.md#startup-failures)).

## Typical setups

Replace the uppercase placeholders and paths. The JSON format is the one most MCP clients use; check the file your client expects. On Windows, write paths as `C:/...`.

### Stdio, read-only

```json
{
  "mcpServers": {
    "clap": {
      "command": "node",
      "args": ["/absolute/path/to/clap-mcp/bin/clap-mcp.js"],
      "env": {
        "REFRACT_TOKEN": "replace-with-your-refract-token",
        "MCP_TOOL_PROFILE": "read-only"
      }
    }
  }
}
```

### Stdio with writes

`read-write` hides the deletion tools. Use `full` to delete or remove. `MCP_APPROVAL_STATE_DIR` is optional: it keeps pending approvals across restarts.

```json
{
  "mcpServers": {
    "clap": {
      "command": "node",
      "args": ["/absolute/path/to/clap-mcp/bin/clap-mcp.js"],
      "env": {
        "REFRACT_TOKEN": "replace-with-your-refract-token",
        "MCP_TOOL_PROFILE": "read-write",
        "MCP_APPROVAL_STATE_DIR": "/absolute/path/to/private/approvals"
      }
    }
  }
}
```

### HTTP, one client

The commands use bash. In PowerShell, write `$env:NAME = "value"` instead of `export NAME="value"`. Give the value of `MCP_HTTP_TOKEN` to your client; it sends it as `Authorization: Bearer`.

```sh
export REFRACT_TOKEN="replace-with-your-refract-token"
export MCP_HTTP_TOKEN="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))")"
export MCP_TOOL_PROFILE=read-only
node bin/clap-mcp.js http
```

### HTTP, several clients

Run `token` once per client. Copy each `token_sha256` into the clients file and give each token to its client. The zero and one hashes below are placeholders.

```json
{
  "clients": [
    {
      "name": "laptop",
      "token_sha256": "0000000000000000000000000000000000000000000000000000000000000000",
      "profile": "read-only"
    },
    {
      "name": "automation",
      "token_sha256": "1111111111111111111111111111111111111111111111111111111111111111",
      "profile": "read-write",
      "export_datasets": ["library", "watchlist"],
      "expires_at": "2027-06-30T23:59:59Z"
    }
  ]
}
```

```sh
node bin/clap-mcp.js token
export REFRACT_TOKEN="replace-with-your-refract-token"
export MCP_HTTP_CLIENTS_FILE="/absolute/path/to/private/clients.json"
node bin/clap-mcp.js http
```

Field rules: [clients file](access-security.md#clients-file).

## Refract access

Choose one mode: `REFRACT_TOKEN`, or the `REFRACT_OAUTH_*` variables. Setting both stops the server. A blank value counts as unset.

| Variable | Default | Values |
| --- | --- | --- |
| `REFRACT_TOKEN` | none | Refract personal key or OAuth access token, visible ASCII characters only. |
| `REFRACT_OAUTH_CLIENT_ID` | none | Required for OAuth. Visible ASCII, up to 8192 characters. |
| `REFRACT_OAUTH_REFRESH_TOKEN` | none | Required for OAuth. Initial refresh token, same limits. |
| `REFRACT_OAUTH_CLIENT_SECRET` | none | Optional, same limits. |
| `REFRACT_OAUTH_STATE_DIR` | none | Required for OAuth. Absolute path of a private, persistent directory. |

Details: [OAuth to Refract](access-security.md#oauth-to-refract).

## Tools

| Variable | Default | Values |
| --- | --- | --- |
| `MCP_TOOL_PROFILE` | `read-only` | `read-only`, `read-write` or `full`. See [profiles](access-security.md#profiles). |
| `MCP_EXPERIMENTAL_GAMES` | off | Set to `true` on the server to enable [experimental game reads](tools/games.md) in all profiles. |
| `MCP_EXPERIMENTAL_GAME_WRITES` | off | Set to `true` with experimental game reads enabled. A write profile and explicit approval are required. |
| `MCP_EXPORT_DATASETS` | video datasets with `full`, none otherwise | Comma-separated list: `library`, `watchlist`, `history`, `ratings`, `lists`, `list_items`. Experimental game datasets require explicit permission. Empty: export disabled. |
| `MCP_CONFIRM_LOG_WATCH` | `true` | `true` or `false`. `false` removes the approval of `log_watch` only. |
| `MCP_AUDIT_LOG` | `true` | `true` or `false`. See [audit log](access-security.md#audit-log). |
| `MCP_APPROVAL_STATE_DIR` | none (memory) | Absolute path. See [keeping approvals](tools/common.md#keeping-approvals). |

## Language

| Variable | Default | Values |
| --- | --- | --- |
| `MCP_LANGUAGE` | `en` | `en` or `fr`. Language of tool descriptions, forms, messages and command-line help, for the whole process and all its clients. |

## Execution limits

Integers from 1 to the maximum. They apply to stdio and HTTP. Rate and concurrency are counted per process. Time, requests and bytes are counted per call, pages and retries included.

| Variable | Default | Maximum | Limit | Code |
| --- | ---: | ---: | --- | --- |
| `MCP_MAX_CALLS_PER_MINUTE` | 300 | 1 000 000 | Calls per minute. | `MCP_RATE_LIMITED` |
| `MCP_MAX_TOOL_CALLS_PER_MINUTE` | 120 | 1 000 000 | Calls per minute to one tool. | `MCP_RATE_LIMITED` |
| `MCP_MAX_CONCURRENT_CALLS` | 8 | 1024 | Simultaneous calls. | `MCP_CONCURRENCY_LIMIT` |
| `MCP_TOOL_TIMEOUT_MS` | 75 000 | 3 600 000 | Duration of a call, in milliseconds. | `MCP_TIME_BUDGET_EXCEEDED` |
| `MCP_MAX_UPSTREAM_REQUESTS` | 128 | 100 000 | Refract requests per call. | `MCP_REQUEST_BUDGET_EXCEEDED` |
| `MCP_MAX_UPSTREAM_BYTES` | 16 777 216 (16 MiB) | 1 073 741 824 | Bytes read from Refract per call. | `MCP_UPSTREAM_BYTES_EXCEEDED` |
| `MCP_MAX_RESPONSE_BYTES` | 4 194 304 (4 MiB) | 1 073 741 824 | Bytes of one Refract response. | `MCP_RESPONSE_TOO_LARGE` |
| `MCP_MAX_RESULT_BYTES` | 1 048 576 (1 MiB) | 1 073 741 824 | Bytes of the serialized MCP result. | `MCP_RESULT_TOO_LARGE` |
| `MCP_REFRACT_REQUESTS_PER_MINUTE` | 110 | 1 000 000 | Requests sent to Refract per sliding minute. | `MCP_UPSTREAM_QUOTA` |

Above `MCP_REFRACT_REQUESTS_PER_MINUTE`, requests wait for their turn. If the wait exceeds the time left for the call, the error is `MCP_UPSTREAM_QUOTA` with `retry_after_seconds`. Refract accepts 120 requests per minute and per key. This counter belongs to one process: several instances, or other applications using the same key, add up.

A reached limit returns an error, never a partial result.

## HTTP

| Variable | Default | Values |
| --- | --- | --- |
| `PORT` | `8080` | Integer from 0 to 65535. |
| `MCP_HTTP_HOST` | `127.0.0.1` | IPv4 address, IPv6 address or `localhost`. The Docker image sets `0.0.0.0`. |
| `MCP_HTTP_TOKEN` | none | Bearer token of at least 32 characters (letters, digits, `._~+/-`, trailing `=`), different from the Refract secrets. |
| `MCP_HTTP_TOKEN_EXPIRES_AT` | never | RFC 3339 date with seconds and time zone. Requires `MCP_HTTP_TOKEN`. |
| `MCP_HTTP_CLIENTS_FILE` | none | Absolute path of a JSON file of clients. |
| `MCP_OAUTH_ISSUER` | none | `https` URL of the issuer (`http` accepted for localhost). |
| `MCP_OAUTH_RESOURCE` | none | Exact public URL of the endpoint, ending with `/mcp`. |
| `MCP_OAUTH_ALLOWED_SUBJECTS` | none | Allowed `sub` values, comma-separated. |

HTTP requires at least one method: `MCP_HTTP_TOKEN`, `MCP_HTTP_CLIENTS_FILE` or the three `MCP_OAUTH_*` variables. See [access security](access-security.md).

## Shutdown

| Variable | Default | Values |
| --- | --- | --- |
| `MCP_SHUTDOWN_GRACE_MS` | `8000` | Integer from 0 to 9000. Time left to running calls after `SIGTERM` or `SIGINT`. |
