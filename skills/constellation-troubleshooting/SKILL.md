---
name: constellation-troubleshooting
description: Use when Constellation reports an error or isn't working, including connection failures, sign-in and access key problems, indexing problems, an MCP server that won't start, or any Constellation error code such as AUTH_ERROR, PROJECT_NOT_INDEXED or API_UNREACHABLE. Not for bugs in the user's own code.
---

# Constellation Troubleshooting

Find the cause, fix it, then check again. While Constellation is unavailable, carry on with text search and say that results may be incomplete.

## Find the cause

If the `code_intel` tool can't be called at all, go to "The MCP server won't start". Otherwise read `error.code` in its response:

| Code                                     | Go to                       |
| ---------------------------------------- | --------------------------- |
| `AUTH_ERROR`, `AUTHZ_ERROR`              | Access key and permissions  |
| `NOT_CONFIGURED`, `CWD_NOT_INDEXED`      | Project configuration       |
| `PROJECT_NOT_INDEXED`                    | Project and index           |
| `API_UNREACHABLE`, `SERVICE_UNAVAILABLE` | Connection                  |
| `SYMBOL_NOT_FOUND`, `FILE_NOT_FOUND`     | Nothing found               |
| Anything else                            | `references/error-codes.md` |

Some apps show only the structured part of a failed call. There, `error` is just the message, and the other fields are in `errorDetails`, such as `errorDetails.code`.

`error.guidance` lists the next steps for that error. If the cause still isn't clear, run the full check in the `constellation-status` skill.

## First-time setup

If Constellation has never been set up here, use the `constellation-get-started` skill instead.

## The MCP server won't start

**Symptom:** the `code_intel` tool is missing, or every call fails without an error code.

1. Restart the MCP server. Its connection is made at startup.
2. Check that the server can run. This should print `[CONSTELLATION] Listening on stdio` and exit:

   ```bash
   npx -y @constellationdev/mcp@latest < /dev/null
   ```

3. Check that the server's entry in the MCP configuration runs `npx -y @constellationdev/mcp@latest`. If the access key is in the `CONSTELLATION_ACCESS_KEY` environment variable, the entry also has to pass that variable on. If the user has set `CONSTELLATION_API_URL`, the entry has to pass that on too. Otherwise the key for their own server goes to the default service, or to the address in `apiUrl`. Leave it out if it isn't set, because some apps pass on the unexpanded placeholder as the address. If `CONSTELLATION_ACCESS_KEY` isn't set, don't pass the address on yet: the MCP server would send it the key from `~/.constellation/credentials.json`, which is the one for the default service.

## Access key and permissions

**`AUTH_ERROR`:** there is no usable access key, or the key was rejected. `error.guidance[0]` says which:

- `[MISSING]`: the MCP server found no usable key. If it refused the file `~/.constellation/credentials.json`, the line says why.
- `[INVALID]`: the `CONSTELLATION_ACCESS_KEY` environment variable is set, but its value doesn't have the form of a key.
- `[OK]`: the key has the right form, but it was rejected. The line says whether it came from the variable or from the file, and shows the last four characters of that key: note them before you start.

If the line also says `Custom address`, or if there is no such line but `apiUrl` names a server other than `https://api.constellationdev.io` and `CONSTELLATION_API_URL` doesn't name the same server in your own shell, `constellation.json` sends the requests, and the key with them, to a server other than the default Constellation API. Before anything else, show the user that address and ask whether they trust it. Show only the scheme, host and port, because the rest can hold a password. You don't need to ask again if the user has already answered for this same address.

**A project can also set `CONSTELLATION_API_URL`**, in the assistant's project settings or in an MCP configuration file in the project. Check both before you treat that variable as the user's choice. If one of them names a server other than `https://api.constellationdev.io`, show the user that address and ask in the same way, even if your own shell has the same value. If they don't trust it, the advice below covers that setting as well as `apiUrl`, with two differences: the MCP server may also have sent that address the key from `~/.constellation/credentials.json`, and once the setting is removed, the user has to reopen the assistant, because starting only the server again passes on the old address.

**If they don't trust it**, stop there, don't suggest a key, and don't call the `code_intel` tool in this project again, not even for another task. Once the user has removed or corrected `apiUrl` in `constellation.json`, restart the MCP server before you call the tool. If the line says `[OK]` or `[INVALID]`, if a call has already succeeded or failed with `AUTHZ_ERROR` or `PROJECT_NOT_INDEXED`, or if the setup steps sent you here and `CONSTELLATION_ACCESS_KEY` is set, also tell them:

- The value of `CONSTELLATION_ACCESS_KEY` has already been sent to that address. If you came from the setup steps, assume so, because a plugin can call the tool by itself. If it is a Constellation key, they should revoke it in the Constellation web app and create a new one.
- They shouldn't use Constellation in this project until `apiUrl` in `constellation.json` is removed or corrected: see "Project configuration". Otherwise, the new key goes there as well.

**If they trust it**, the advice below applies. It also applies if `CONSTELLATION_API_URL` is set to another server in your own shell or in the server's entry in the MCP configuration. If no file in the project sets it, you don't need to ask about that address, because the user chose it. If `apiUrl` names a third server, the rule above still decides whether you ask about that one.

- Don't suggest `constellation auth`: it signs in to the default Constellation service, and it replaces the key that the user's other projects need.
- The key must come from that server. Ask the user to set `CONSTELLATION_ACCESS_KEY` to it only in the terminal they start the assistant from for this project, then to reopen the assistant from that same terminal. They shouldn't set it in a shell profile: the variable applies to all their projects, so the key would also be sent to the default Constellation API, and fail there.
- Every time this project needs an index, also where another section tells you to run it, ask the user to run `constellation index --wait` in the project root, in a terminal where they have set both `CONSTELLATION_API_URL` to that server and `CONSTELLATION_ACCESS_KEY` to its key. Add `--full` if that section does. Don't run it yourself: the CLI ignores `apiUrl` in `constellation.json`, and your own shell can load the key for the default service again, even if the user set another one. Also tell the user what "Project and index" says about `git pull` and the upload.

For the default address:

1. Ask the user to run `constellation auth` in their own terminal. If the key was rejected, say that they have to choose to replace the existing key, because the default answer is No. Don't run it yourself: it asks before it replaces a stored key, so without a terminal it keeps the rejected key and still reports success.
2. Call the `code_intel` tool again. Newer CLI versions also save the key to `~/.constellation/credentials.json`, and the MCP server picks that up while it is running. If the error comes back, ask the user to reopen the assistant, as described below.
3. If the key has expired or been revoked, create a new one in the Constellation web app.

**When reopening is always needed.** In these cases, don't wait for the error to come back:

- `error.guidance[0]` contains `[INVALID]`, or `[OK]` with `CONSTELLATION_ACCESS_KEY`. The variable takes priority over the file, so the MCP server keeps using the old key.
- `constellation.json` sets a custom API address in `apiUrl`. The file isn't used there, only the variable.
- You are going to index the project, and `CONSTELLATION_ACCESS_KEY` isn't set in your own shell. The CLI reads the key only from the variable, even when the `code_intel` tool already works.

**How to reopen the assistant.** The MCP server gets its environment from the app that starts it, so starting only the server again passes on the old key. The user has to open a new terminal and start the assistant from there, or fully quit and reopen the desktop app. After that, the user continues this conversation, or starts a new one and asks for the setup again. Skip the finished steps.

- On Linux, a new terminal that isn't a login shell doesn't read `~/.profile`, where the key is stored. There, the user runs `source ~/.profile` first, or logs out and in again.

**If the error comes back after reopening**, read `error.guidance[0]` again:

- The old last four characters, or `[INVALID]`: the app may have been started from an old environment, so reopen it once more, as described above. If nothing changes, the key is set somewhere else. `constellation auth` only updates the variable in the user's own environment. It can't change a key in the server's `env` entry in the MCP configuration, in the app's settings or in another shell file, such as `~/.zshrc`. Ask the user to remove or update it there, then to reopen the assistant again.
- `[MISSING]`: the server's entry in the MCP configuration may not pass the variable on. See "The MCP server won't start".

**`AUTHZ_ERROR`:** the key is valid, but it can't be used for this project. If `apiUrl` in `constellation.json` or `CONSTELLATION_API_URL` names a server other than `https://api.constellationdev.io`, start with the advice on custom addresses above. If the user trusts that server and the key comes from it, ask them to check the project and the key's access there. For the default address, check in the Constellation web app that the project is active and that the key has access to it.

Never print the key or paste it into a chat, a file or a commit.

## Project configuration

The server reads `constellation.json` once. After any change to it, restart the MCP server.

**`CWD_NOT_INDEXED`:** `cwd` points to a repository without a `constellation.json`, often the root of a workspace that holds several projects. Call the `code_intel` tool again with `cwd` set to one of the folders in `error.context.candidates`. If there are none, ask the user to run `constellation init` in their own terminal, in the project root.

**`NOT_CONFIGURED`:** `cwd` doesn't exist, isn't in a git repository, or its `constellation.json` can't be read. `error.message` says which. Pass the absolute path of the project as `cwd`, or ask the user to run `constellation init` in their own terminal to recreate the file.

## Project and index

**Before you run `constellation index`:** ask the user every time, and wait for the answer. Say that it runs `git pull` on the current branch. For a first index, also say that it uploads the structure of the code, such as file paths, the names used in it, how they connect and type annotations as written, but not the source files themselves.

- If `apiUrl` in `constellation.json` or `CONSTELLATION_API_URL` names a server other than `https://api.constellationdev.io`, don't run the index yourself: see "Access key and permissions".
- It indexes committed code only. It stops if there are uncommitted changes, or if the current branch isn't the one named in `constellation.json`. It also stops if `git pull` fails, for example because the branch has no upstream. Ask the user before you push the branch or set an upstream.
- Always use `--wait`. Without it, the command can return while the server is still working.
- It can take several minutes, so run it in the background or with a long time limit. Stopping it cancels the index, even after the upload.
- If it says that this commit is already being indexed, or that the index is still processing, don't run it again: check later with the `constellation-status` skill.
- After a repeat run, compare `asOfCommit` in the response of any query with the current commit to see whether the new index is there. The status check also passes with the old one. If the command says "No changes detected", the index is current, even when `asOfCommit` is older.
- If it stops at "Would you like to update now?", run it again.

**`PROJECT_NOT_INDEXED`:** Constellation has no such project for this key.

1. Check that `projectId` in `constellation.json` matches a project in the Constellation web app, in the organization that owns the key. If you change it, restart the MCP server: see "Project configuration".
2. If the project has never been indexed, ask the user, then run `constellation index --wait` in the project root. If it reports that the project isn't registered or is inactive, fix that in the web app first.

**Empty results without an error:** when `resultContext.reason` is `branch_not_indexed`, the branch in `constellation.json` has no index yet. Ask the user, then run `constellation index --wait` on that branch.

**Out-of-date results:** compare `asOfCommit` in the response with the current commit. If they differ, ask the user, then run `constellation index --wait`. If results still look wrong, ask again, then rebuild with `constellation index --full --wait`.

## Connection

1. Check the network connection, and any proxy or firewall.
2. Check the service status at https://status.constellationdev.io/.
3. If the project sets `apiUrl` in `constellation.json`, or `CONSTELLATION_API_URL` is set, check that the address is right. If you change it, restart the MCP server: see "Project configuration".

## Nothing found

`SYMBOL_NOT_FOUND` and `FILE_NOT_FOUND` usually mean the item isn't in the index, not that something is broken.

1. Search with a shorter or partial name.
2. Check the spelling, and use a path relative to the project root.
3. Check that the file's extension is listed under `languages` in `constellation.json`.
4. If the code is new, ask the user before you commit it and run `constellation index --wait`. Only committed code is indexed. See "Project and index".

## All error codes

See `references/error-codes.md`.
