# Live check with a real account

[Version française](fr/essai-reel.md)

Use this guide to check the tools against your own Refract account. It has two parts:

1. **Read only**: one command, `npm run check:live`. It writes nothing.
2. **Writes**: manual steps, on test titles and a private test list.

## Part 1: read only

### What the command does

It starts the server over stdio in `read-only` mode (with `library` and `lists` export allowed) and calls each read tool with small limits. It prints one line per call, in English or in French with `MCP_LANGUAGE=fr`:

- `OK`: the tool answered. The number of items and the duration are shown.
- `SKIPPED`: nothing to read, with the reason (for example, empty library).
- `FAILED`: the error code and `request_id`. For `INSUFFICIENT_SCOPE`, the scope to add is shown.

The last line is `Total: … OK, … SKIPPED, … FAILED (… s).`. The command shows no title, rating, date, ID or token. It only reads. The exit code is `0` if nothing fails, `1` otherwise. It needs `REFRACT_TOKEN`; OAuth variables must not be set.

### Step 1: create a short-lived key

1. In Refract, open **Intégrations → Accès et applications connectées**.
2. Create an `rfk_…` key.
3. Select only `library:read`, `history:read`, `ratings:read` and `lists:read`.
4. Choose a short duration, for example 1 day.

### Step 2: put the key in the session

Paste the key at the prompt. It is not written to a file or typed on the command line, so it stays out of the history.

**Windows PowerShell 5.1**:

```powershell
$secure = Read-Host "REFRACT_TOKEN" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $env:REFRACT_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
Remove-Variable secure, bstr
```

**bash (Git Bash, Linux, macOS)**:

```bash
read -rs -p "REFRACT_TOKEN: " REFRACT_TOKEN && export REFRACT_TOKEN && echo
```

### Step 3: run the check

In the same session, from the repository root, after `npm ci`:

```sh
npm run check:live
```

### Step 4: read the result

- All `OK`: the read tools work with your account.
- `SKIPPED`: there is nothing to read for that tool. It is not an error.
- `FAILED`: note the code and `request_id`. For `INSUFFICIENT_SCOPE`, add the scope to the key and run again.

### Limits of the check

- `get_analytics` reads your whole history, then counts the last 30 days. Some other tools also read several pages (for example `search_library`).
- `remove_*` and other writes are not tested.
- The suggested scope comes from the tool description. Refract does not name the missing scope.

## Part 2: writes, by hand

These steps change your account. You need an MCP client that supports approval forms.

Approvals: `log_watch` (by default), `set_status` to `completed` for a movie, and every deletion and removal ask you to approve. Deletions and removals also need the `full` profile: `remove_watch`, `remove_rating`, `remove_from_library`, `delete_list`, and `remove` in `set_watchlist` and `modify_list_items`. Use `full` for the whole test. See [approvals](tools/common.md#approvals).

### Start the server

Create a second short-lived key with `library:write`, `history:write`, `ratings:write` and `lists:write`, and set it as in step 2. Then start a local HTTP server:

**Windows PowerShell 5.1**:

```powershell
$env:MCP_TOOL_PROFILE = "full"
$env:MCP_HTTP_TOKEN = node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
$env:MCP_HTTP_TOKEN | Set-Clipboard
node bin/clap-mcp.js http
```

**bash**:

```bash
export MCP_TOOL_PROFILE=full
export MCP_HTTP_TOKEN="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))")"
echo "$MCP_HTTP_TOKEN"
node bin/clap-mcp.js http
```

Connect your client to `http://127.0.0.1:8080/mcp` with that token as `Authorization: Bearer`. The client must support MCP `2026-07-28` over HTTP. Otherwise, use [stdio](configuration.md#stdio-with-writes) with `MCP_TOOL_PROFILE` set to `full`.

### Steps

Choose two **test titles** (A and B): little-known movies you have not watched or saved. The **private test list** is created in step 5. To get the `ids.refract` of a title that is not in your library, use `search_library` with an external ID (it may add the title to the Refract catalog). Read the title shown in every approval form. Check each effect in Refract, then undo it.

| # | Tool | Approval | Expected effect | Undo |
| --- | --- | --- | --- | --- |
| 1 | `set_watchlist` (`add`) | no | Title A is on the watchlist (`get_watchlist`). | `set_watchlist` (`remove`), approval, `full`. Do it before step 2. |
| 2 | `set_rating` (`private`) | no | The rating is in `get_ratings`. | `remove_rating`, approval, `full`. |
| 3 | `log_watch` | yes | A watch is recorded (`get_history`). | `remove_watch` with the play ID, approval, `full`. |
| 4 | `set_status` (`completed`) | yes, for a movie | Status becomes completed. For a movie, a first watch may be recorded. | `remove_watch` on that watch (approval, `full`), then check the watchlist. |
| 5 | `create_list` (`private`) | no | The list is in `get_lists`. | Step 7. |
| 6 | `modify_list_items` (`add`) ×2, `reorder_list` | no, private list | Titles A and B are in the list and their order changes. | `modify_list_items` (`remove`), approval, `full`. |
| 7 | `delete_list` | yes, `full` | The test list disappears. | No undo: recreate the list if needed. |

### Avoid unless needed: `remove_from_library`

**Warning**: `remove_from_library` **permanently** erases the status, watches, rating and review of a title. It cannot be undone. It needs `full` and an approval.

To test it:

1. Add a test title to the library, with nothing else.
2. Check that it is there.
3. Remove it with `remove_from_library` and approve.

Never test it on a title you follow or rate.

## Clean up

1. Delete the test list and check that the test titles have no watchlist entry, rating or watch left.
2. Run `npm run check:live` again to check that reads still work.
3. Stop the server (`Ctrl+C`), then clear the variables:

```powershell
Remove-Item Env:REFRACT_TOKEN, Env:MCP_HTTP_TOKEN, Env:MCP_TOOL_PROFILE -ErrorAction SilentlyContinue
```

```bash
unset REFRACT_TOKEN MCP_HTTP_TOKEN MCP_TOOL_PROFILE
```

4. In Refract, delete the keys in **Intégrations → Accès et applications connectées**.

Never paste a key into a chat, a ticket or a file.
