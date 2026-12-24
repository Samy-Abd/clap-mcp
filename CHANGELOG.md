# Changelog

[Version française](docs/fr/changements.md)

## Unreleased

### Breaking changes

- The default profile is now `read-only` instead of `full`. To write, set `MCP_TOOL_PROFILE=read-write` or `full`. `export_data` is hidden by default.
- `log_watch` asks for approval in a form. A stateless HTTP 2025 client gets `CONFIRMATION_UNAVAILABLE`. `MCP_CONFIRM_LOG_WATCH=false` restores direct writes.
- `export_data` is paginated: `limit` (500 by default), `cursor`, `has_more`, `next_cursor`. Clients must assemble the pages.
- `MCP_MAX_RESULT_BYTES` drops from 4 MiB to 1 MiB.
- Requests to Refract are limited to 110 per minute (`MCP_REFRACT_REQUESTS_PER_MINUTE`).
- The server answers in English by default. `MCP_LANGUAGE=fr` restores French.

### Added

- Cloudflare Workers: `src/worker.js`, `wrangler.jsonc` and approvals kept in a Durable Object.
- Deploy buttons for Cloudflare and Google Cloud Run.
- `clap-mcp` command: stdio, `http`, `token`, `--help`, `--version`.
- `export_data`: `from` and `to` bounds for history.
- OAuth to Refract, with token renewal and encrypted state.
- HTTP access: `MCP_HTTP_TOKEN` expiry, a clients file with live revocation, incoming OAuth, a profile and audit label per client.
- Unauthenticated `/health` and graceful shutdown (`MCP_SHUTDOWN_GRACE_MS`).
- Titles and list names in approval forms.
- Error messages for each code.
- `Dockerfile`, ESLint, test coverage, dependency audit, image build in CI and Dependabot.
- `npm run check:live`: read-only check on a real account that prints no personal data.
- Clear messages for a port in use, a badly copied `REFRACT_TOKEN` and unusable approval storage (`APPROVAL_STORAGE_UNAVAILABLE`).
- Documentation in English, with a French version in `docs/fr/`. New guides: getting started, architecture and contributing.
