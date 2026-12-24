# Getting started

[Version française](fr/demarrage.md)

This guide takes you from a fresh clone to a first answer, in read-only mode.

## 1. Install

You need [Node.js](https://nodejs.org) 20 or later and Git.

```sh
git clone https://github.com/Samy-Abd/clap-mcp
cd clap-mcp
npm ci
node bin/clap-mcp.js --version
```

The last command prints the version. If it fails, check `node --version`.

## 2. Create a Refract key

In Refract, open **Intégrations → Accès et applications connectées** and create a personal key (`rfk_…`). Select only these scopes for now:

- `library:read`
- `history:read`
- `ratings:read`
- `lists:read`

Give the key an expiry date. Keep it out of chats, tickets and versioned files. [Refract authentication](https://getrefract.app/developers/authentication)

## 3. Connect your MCP client

Add this server to your client's configuration. Use the absolute path of your clone. On Windows, use forward slashes, for example `C:/Users/you/clap-mcp/bin/clap-mcp.js`.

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

The file name and format depend on the client. The three things that matter are the command, its argument and the environment variables. Restart the client after the change.

## 4. Make a first call

Ask your client:

- "Show five titles from my Refract library."
- "What are my next episodes?"

The client should call `get_library` or `get_up_next`. If no tool appears or a call fails, open [troubleshooting](troubleshooting.md).

You can also test every read tool from a terminal with the [live check](live-check.md). It prints no personal data.

## 5. Allow writes

Do this only when you need it.

1. Add the [write scopes](access-security.md#refract-scopes) you need to the Refract key.
2. Set `MCP_TOOL_PROFILE` to `read-write`, or to `full` for deletions, removals and export.
3. Restart the client.

Some writes open an approval form. Read the title in the form before you accept. If your client does not support forms, these calls are refused. For `log_watch` only, `MCP_CONFIRM_LOG_WATCH=false` turns the form off.

Start with something you can undo, such as adding a movie to your watchlist.

## Next steps

- [Common behavior and recipes](tools/common.md)
- [All environment variables](configuration.md)
- [Host Clap over HTTP](http-and-deployment.md)
