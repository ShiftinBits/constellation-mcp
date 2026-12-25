---
name: constellation-status
description: Use to check whether Constellation is working, covering the connection, access key, project access and index. Triggers include "is Constellation working", "check Constellation status", "run a health check" and "is the project indexed". Also use it first when troubleshooting.
---

# Constellation Status

Check Constellation with the `code_intel` tool. The quick check covers the connection and access. The full check also covers the index.

## Quick check

Call the `code_intel` tool with this code:

```javascript
return await api.ping();
```

If `result.pong` is `true`, the server is running, the access key was accepted and the project is accessible. This says nothing about the index.

## Full check

Call the `code_intel` tool with this code:

```javascript
await api.ping(); // fails with a clear error code if access is the problem
return await api.getCapabilities();
```

Read these fields from `result`:

- `isIndexed`: `true` when the branch has an index. `false` means there is no index only when `limitations` contains "Project not indexed". Any other text there means the check itself failed
- `fileCount`, `symbolCount` and `supportedLanguages`: what the index holds
- `indexedBranch` and `lastIndexedAt`: which branch it covers and how old it is
- `partialIndex`: present only when the last index skipped some work, so results may be incomplete

## Report

Give one line each for the server, API, access and index, then the next step if something is wrong. The codes in the table are in `error.code`. Use the first row that fits.

Some apps show only the structured part of a failed call. There, `error` is just the message, and the other fields are in `errorDetails`, such as `errorDetails.code`.

| Outcome                                                             | Server      | API         | Access          | Index                                 | Next step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------- | ----------- | ----------- | --------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isIndexed` is `true`                                               | OK          | OK          | OK              | OK, with files, symbols and languages | None. If `partialIndex` is present, warn that results may be incomplete                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `isIndexed` is `false`, with "Project not indexed" in `limitations` | OK          | OK          | OK              | Not indexed                           | If an index is still running, check again later. If `apiUrl` in `constellation.json` or `CONSTELLATION_API_URL` names a server other than `https://api.constellationdev.io`, don't run the index yourself: see "Access key and permissions" in the `constellation-troubleshooting` skill. Otherwise, ask the user, then run `constellation index --wait`. Say that it runs `git pull` first. For a first index, also say what it uploads: see "Project and index" in the `constellation-troubleshooting` skill |
| `isIndexed` is `false`, with any other `limitations`                | OK          | OK          | OK              | Not checked                           | Give the text in `limitations`, then try again later. Don't suggest indexing                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `pong` is `true` (quick check)                                      | OK          | OK          | OK              | Not checked                           | Run the full check to see the index                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `AUTH_ERROR` with `Custom address` in `error.guidance[0]`           | OK          | Not checked | Custom address  | Not checked                           | Show the user that address and ask whether they trust it, before you suggest a key: see "Access key and permissions" in the `constellation-troubleshooting` skill                                                                                                                                                                                                                                                                                                                                              |
| `AUTH_ERROR` with `[MISSING]` in `error.guidance[0]`                | OK          | Not checked | No key          | Not checked                           | Ask the user to run `constellation auth` in their own terminal, then call the `code_intel` tool again. If the error comes back, reopen the assistant from a new terminal: see "Access key and permissions" in the `constellation-troubleshooting` skill                                                                                                                                                                                                                                                        |
| Any other `AUTH_ERROR`                                              | OK          | OK          | Key rejected    | Not checked                           | Ask the user to run `constellation auth` in their own terminal, then call the `code_intel` tool again. If the error comes back, reopen the assistant from a new terminal: see "Access key and permissions" in the `constellation-troubleshooting` skill                                                                                                                                                                                                                                                        |
| `AUTHZ_ERROR`                                                       | OK          | OK          | Denied          | Not checked                           | Check in the Constellation web app that the project is active and the key has access to it                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `PROJECT_NOT_INDEXED`                                               | OK          | OK          | Unknown project | Not checked                           | Check `projectId` in `constellation.json` and that the key belongs to the right organization                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `API_UNREACHABLE`                                                   | OK          | Unreachable | Not checked     | Not checked                           | Check the network, and `apiUrl` in `constellation.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Any other code                                                      | OK          | Not checked | Not checked     | Not checked                           | Give `error.message` and the first useful step in `error.guidance`                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| The tool can't be called                                            | Unreachable | Not checked | Not checked     | Not checked                           | Restart the MCP server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Keep the report brief. For the details of any error, use the `constellation-troubleshooting` skill.
