---
name: constellation-get-started
description: Use to set up Constellation in a project, or when the access key is missing, constellation.json is missing or the project has never been indexed. Covers installing the CLI, signing in, creating the project configuration, indexing and checking the result. Not for code search or analysis.
---

# Get Started with Constellation

Walk the user through these steps in order. Skip any that are already done. Where a step says to ask, wait for the user's answer before you act.

Don't run `constellation auth` or `constellation init` yourself. Both can ask questions. Without a terminal they stop, change nothing and still report success.

**If `constellation.json` already exists, check its `apiUrl` first.** If that names a server other than `https://api.constellationdev.io`, the access key is sent there, including one that is already set. Before you do anything else, show the user the address and ask whether they trust it. Show only the scheme, host and port, because the rest can hold a password. You don't need to ask if `CONSTELLATION_API_URL` already names the same server in your own shell and no file in the project sets it: then the user chose it, so go on as if they trust it. Also ask if the assistant's project settings or an MCP configuration file in the project sets `CONSTELLATION_API_URL` to a server other than `https://api.constellationdev.io`, even if there is no `constellation.json` yet.

- **If they don't trust it**, stop the setup, and don't call the `code_intel` tool in this project again, not even for another task. Once the user has removed or corrected `apiUrl` in `constellation.json`, restart the MCP server before you call the tool. If a file in the project sets the address in `CONSTELLATION_API_URL`, the user has to remove it there and reopen the assistant instead. If `CONSTELLATION_ACCESS_KEY` is set, or if a file in the project sets the address, treat the key as already sent to that address, because a plugin can call the tool by itself: see "Access key and permissions" in the `constellation-troubleshooting` skill.
- **If they trust it**, follow the steps with these changes:
  - Step 2: don't suggest `constellation auth`. The key must come from that server, so one that was set without `CONSTELLATION_API_URL` may be the wrong one: see "Access key and permissions" in the `constellation-troubleshooting` skill.
  - Step 3: skip it if `constellation.json` already exists. `constellation init` writes the file again without `apiUrl`, which moves the project to the default service.
  - Step 4: before you call the tool, check in your own shell that `CONSTELLATION_API_URL` names that server and that `CONSTELLATION_ACCESS_KEY` is set, without printing the key. If either is missing, don't call the tool yet. Ask the user to set `CONSTELLATION_API_URL` to the value of `apiUrl` and `CONSTELLATION_ACCESS_KEY` to the key from that server, both in one terminal, and to start the assistant from that same terminal. With only `CONSTELLATION_API_URL` set, the MCP server sends that address the key from `~/.constellation/credentials.json`, which is the one for the default service. They shouldn't set the variables in a shell profile, because they apply to all their projects. If both were already set before you asked, ask the user whether that key is from this server, because a shell file can load the one for the default service. If it isn't, don't call the tool until they have set the right key in the same way. Call the tool only once both are set, and skip the rest of step 4 unless it reports `[MISSING]`. In that case, ask the user to reopen the assistant from that same terminal.
  - Step 6: don't run the index yourself. Ask the user to run `constellation index --wait` in the project root, in a terminal where they have set both `CONSTELLATION_API_URL` and `CONSTELLATION_ACCESS_KEY` as in step 4. A new terminal needs both again. The CLI ignores `apiUrl` in the file and reads only `CONSTELLATION_API_URL`, and your own shell can load the key for the default service again, even if the user set another one. Also tell the user what step 6 says about `git pull` and the upload, and wait until they say that the index is done.

1. Ask before installing the CLI globally with `npm install -g @constellationdev/cli`. If the user would rather not, run it on demand with `npx @constellationdev/cli`.
2. Check in your own shell whether `CONSTELLATION_ACCESS_KEY` is set, without printing its value: `test -n "$CONSTELLATION_ACCESS_KEY" && echo set`, or `Test-Path Env:CONSTELLATION_ACCESS_KEY` in PowerShell. If it is set, the user has signed in before, so skip the rest of this step. Otherwise, ask the user to run `constellation auth` in their own terminal. It stores the access key in the `CONSTELLATION_ACCESS_KEY` environment variable. Newer versions also save it to `~/.constellation/credentials.json`, where the MCP server can read it. A valid key starts with `ak:`.
3. Ask the user to run `constellation init` in their own terminal, in the project root. It asks for the project ID, which is in the Constellation web app. Check that `constellation.json` exists before you go on. If it existed before and has changed, restart the MCP server, unless step 4 has the user reopen the assistant.
4. Call the `code_intel` tool, with the absolute path of the project root as `cwd` if `constellation.json` is new. Skip the rest of this step only if the variable was already set in step 2 and the tool doesn't report `[MISSING]` in `error.guidance[0]`. Otherwise, ask the user to reopen the assistant, because the MCP server gets its environment from the app that starts it. If the variable wasn't set in step 2, do this even if the `code_intel` tool already works: you do the indexing in step 6 yourself, and the CLI reads the key only from the environment variable, which you can't see yet. The user has to open a new terminal and start the assistant from there, or fully quit and reopen a desktop app. After that, the user continues this conversation, or starts a new one and asks for the setup again. Skip the finished steps and carry on with step 5. On Linux, a new terminal that isn't a login shell doesn't read `~/.profile`, where the key is stored: there, the user runs `source ~/.profile` first, or logs out and in again.
5. Ask before committing `constellation.json` and any other files `constellation init` created, and say which branch is checked out. Uncommitted files stop the next step.
6. Ask before running `constellation index --wait`. Say that it runs `git pull` on the current branch, and that it uploads the structure of the code, such as file paths, the names used in it, how they connect and type annotations as written, but not the source files themselves.
   - It indexes committed code only. It stops if there are uncommitted changes, or if the current branch isn't the one named in `constellation.json`. It also stops if `git pull` fails, for example because the branch has no upstream. Ask the user before you push the branch or set an upstream.
   - It can take several minutes, so run it in the background or with a long time limit. Stopping it cancels the index, even after the upload.
   - If it says that this commit is already being indexed, or that the index is still processing, don't run it again: check later with the `constellation-status` skill.
   - If it stops at "Would you like to update now?", run it again.
   - Ask again before every later run, and always use `--wait`. Without it, the command can return while the server is still working.
7. Check the setup with the `constellation-status` skill. The MCP server finds a new `constellation.json` by itself, but if it was started before the file existed, every call needs the absolute path of the project root as `cwd`.

## If the key is still missing

The CLI reads the key only from the environment variable, so indexing can fail without a key even when the `code_intel` tool works.

A program only sees environment variables that were set before it started. Repeat step 4, and make sure that the new terminal was opened after the key was stored.

Never print the key or paste it into a chat, a file or a commit.

## If a step fails

For any error code, use the `constellation-troubleshooting` skill.
