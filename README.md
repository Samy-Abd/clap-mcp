# Clap

[![CI](https://github.com/Samy-Abd/clap-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Samy-Abd/clap-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![MCP server](https://img.shields.io/badge/MCP-server-blue)](https://modelcontextprotocol.io/)
[![Visits](https://hits.sh/github.com/Samy-Abd/clap-mcp.svg?label=visits)](https://hits.sh/github.com/Samy-Abd/clap-mcp/)

<a href="https://deploy.workers.cloudflare.com/?url=https://github.com/Samy-Abd/clap-mcp"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" height="40"></a>
<a href="https://deploy.cloud.run/?git_repo=https://github.com/Samy-Abd/clap-mcp.git"><img src="https://deploy.cloud.run/button.svg" alt="Run on Google Cloud" height="40"></a>

[Version française](docs/fr/README.md)

Clap is an MCP (Model Context Protocol) server for the movies, series and anime in your Refract account. It lets an MCP client browse your library, log what you watch, rate titles, manage lists, sync changes and export your data. It runs locally over stdio or remotely over Streamable HTTP.

Clap is an independent project. It is not affiliated with or endorsed by Refract.

**Status.** Tests run against simulated Refract responses. Reading has been tried with a real Refract account, on Cloudflare Workers with Meta Muse. Writes and a real OAuth provider have not been verified. You can run the [read-only live check](docs/live-check.md) on your own account.

## What you can ask

- "What should I watch next?"
- "Log the movie I watched last night and rate it 8, privately."
- "Create a private list called Weekend and add these three movies."
- "How much did I watch each month this year?"
- "Export my ratings as CSV."

## Quick start

You need Node.js 20 or later and a Refract personal key. The package is not published on npm, so clone the repository:

```sh
git clone https://github.com/Samy-Abd/clap-mcp
cd clap-mcp
npm ci
```

Then add the server to your MCP client. Many clients use this `mcpServers` format; check your client's documentation.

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

Restart the client and ask it to show your library. The [getting started guide](docs/getting-started.md) covers creating the key, choosing scopes and checking that everything works. Never commit a file that contains your token.

## Deploy

The buttons at the top of this page need this repository to be public. They start in `read-only` and ask for your tokens. Railway needs no button: create a service from the repository. Read [HTTP and deployment](docs/http-and-deployment.md) before going online.

## Choose what Clap may do

`MCP_TOOL_PROFILE` defaults to **`read-only`**.

| Profile | Access |
| --- | --- |
| `read-only` | Browse, analyze and sync. |
| `read-write` | Adds writes, without deletions or removals. |
| `full` | Every tool, including deletions and export. |

Sensitive actions ask for your approval in a form that shows the title or list concerned. This needs an MCP client that supports forms. See [approvals](docs/tools/common.md#approvals).

The server answers in English by default. Set [`MCP_LANGUAGE=fr`](docs/configuration.md#language) for French tool descriptions, forms, error messages and command-line help. Codes and field names never change.

## Tools

| Tool | Use |
| --- | --- |
| [`search_library`](docs/tools/browse.md#search_library) | Find a title by name or external ID. |
| [`get_game_library`](docs/tools/games.md#get_game_library) | Browse the games library (experimental, opt-in). |
| [`get_game_library_entry`](docs/tools/games.md#get_game_library_entry) | View one game in the library (experimental, opt-in). |
| [`search_games`](docs/tools/games.md#search_games) | Search the games library by title (experimental, opt-in). |
| [`get_game_playthroughs`](docs/tools/games.md#get_game_playthroughs) | Browse playthroughs (experimental). |
| [`get_game_sessions`](docs/tools/games.md#get_game_sessions) | Browse play sessions (experimental). |
| [`get_game_ratings`](docs/tools/games.md#get_game_ratings) | Read game ratings (experimental). |
| [`get_list_games`](docs/tools/games.md#get_list_games) | Browse games in a list (experimental). |
| [`get_game_calendar`](docs/tools/games.md#get_game_calendar) | Read planned releases (experimental). |
| [`get_game_stats`](docs/tools/games.md#get_game_stats) | Read game totals (experimental). |
| [`get_game_changes`](docs/tools/games.md#get_game_changes) | Sync game changes (experimental). |
| [`resolve_game`](docs/tools/games.md#resolve_game) | Resolve a catalogue ID with approval (experimental). |
| [`set_game_status`](docs/tools/games.md#set_game_status) | Add a game or change its status (experimental). |
| [`set_game_play`](docs/tools/games.md#set_game_play) | Update a playthrough (experimental). |
| [`log_game_session`](docs/tools/games.md#log_game_session) | Log a dated session (experimental). |
| [`set_game_rating`](docs/tools/games.md#set_game_rating) | Set a rating and visibility (experimental). |
| [`remove_game_rating`](docs/tools/games.md#remove_game_rating) | Remove a rating (experimental). |
| [`modify_list_games`](docs/tools/games.md#modify_list_games) | Add or remove list games (experimental). |
| [`remove_game_from_library`](docs/tools/games.md#remove_game_from_library) | Remove a game and its data (experimental). |
| [`get_library`](docs/tools/browse.md#get_library) | Read the library. |
| [`get_library_entry`](docs/tools/browse.md#get_library_entry) | Read one title and its rating. |
| [`get_watchlist`](docs/tools/browse.md#get_watchlist) | Read the watchlist. |
| [`get_up_next`](docs/tools/browse.md#get_up_next) | See the next episodes to watch. |
| [`get_calendar`](docs/tools/browse.md#get_calendar) | See upcoming episodes. |
| [`get_stats`](docs/tools/browse.md#get_stats) | Read profile statistics. |
| [`get_analytics`](docs/tools/browse.md#get_analytics) | Analyze watches over time. |
| [`get_history`](docs/tools/watches-and-ratings.md#get_history) | Read the watch history. |
| [`log_watch`](docs/tools/watches-and-ratings.md#log_watch) | Log a movie or mark an episode watched. |
| [`remove_watch`](docs/tools/watches-and-ratings.md#remove_watch) | Delete a watch. |
| [`get_ratings`](docs/tools/watches-and-ratings.md#get_ratings) | Read ratings. |
| [`set_rating`](docs/tools/watches-and-ratings.md#set_rating) | Rate a title or an episode. |
| [`remove_rating`](docs/tools/watches-and-ratings.md#remove_rating) | Delete a rating. |
| [`set_status`](docs/tools/library.md#set_status) | Change a title's status. |
| [`set_watchlist`](docs/tools/library.md#set_watchlist) | Add to or remove from the watchlist. |
| [`remove_from_library`](docs/tools/library.md#remove_from_library) | Remove a title and its data. |
| [`get_lists`](docs/tools/lists.md#get_lists) | Read your lists. |
| [`get_list_items`](docs/tools/lists.md#get_list_items) | Read the content of a list. |
| [`create_list`](docs/tools/lists.md#create_list) | Create a list. |
| [`update_list`](docs/tools/lists.md#update_list) | Edit a list. |
| [`modify_list_items`](docs/tools/lists.md#modify_list_items) | Add or remove a title. |
| [`reorder_list`](docs/tools/lists.md#reorder_list) | Reorder a list. |
| [`delete_list`](docs/tools/lists.md#delete_list) | Delete a list. |
| [`get_changes`](docs/tools/sync-and-export.md#get_changes) | Sync changes. |
| [`export_data`](docs/tools/sync-and-export.md#export_data) | Export as JSON or CSV. |

## Documentation

| Goal | Page |
| --- | --- |
| Install Clap and make a first call | [Getting started](docs/getting-started.md) |
| Understand approvals, pagination and errors | [Common behavior](docs/tools/common.md) |
| Look up an environment variable | [Configuration](docs/configuration.md) |
| Host the server | [HTTP and deployment](docs/http-and-deployment.md) |
| Manage profiles, scopes and client access | [Access security](docs/access-security.md) |
| Fix a problem | [Troubleshooting](docs/troubleshooting.md) |
| Try it on a real account | [Live check](docs/live-check.md) |
| Understand the code | [Architecture](docs/architecture.md) |
| Contribute | [Contributing](CONTRIBUTING.md) |

See also the [security policy](SECURITY.md), the [changelog](CHANGELOG.md) and the examples: [stdio client](examples/mcp-stdio.json), [HTTP clients file](examples/clients.example.json), [Docker](examples/docker-run.sh).

## License

The code is released under the [MIT license](LICENSE). The license does not cover the Refract brand, API or data. Use of the API is subject to the [Refract API terms](https://getrefract.app/developers/terms).
