# Constellation Error Codes

Every code the `code_intel` tool can return in `error.code`.

Ask the user every time before you run `constellation index --wait`, and say that it runs `git pull` on the current branch. For a first index, also say what it uploads: see "Project and index" in the `constellation-troubleshooting` skill. It indexes committed code only.

## Access

| Code           | Cause                                                               | Fix                                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_ERROR`   | The access key was rejected                                         | Ask the user to run `constellation auth` in their own terminal, then reopen the assistant from a new terminal: see "Access key and permissions" in the `constellation-troubleshooting` skill |
| `AUTHZ_ERROR`  | The key is valid but can't be used here, or the project is inactive | Check the project's status and the key's access in the Constellation web app                                                                                                                 |
| `AUTH_EXPIRED` | Reserved. An expired key is reported as `AUTH_ERROR` today          | Ask the user to run `constellation auth` in their own terminal, then reopen the assistant from a new terminal: see "Access key and permissions" in the `constellation-troubleshooting` skill |

## Configuration

| Code              | Cause                                                                                   | Fix                                                                                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NOT_CONFIGURED`  | `cwd` doesn't exist or isn't in a git repository, or `constellation.json` can't be read | Pass the project's absolute path as `cwd`, or ask the user to run `constellation init` in their own terminal. Once the file is repaired, restart the MCP server |
| `CWD_NOT_INDEXED` | `cwd` is in a repository without a `constellation.json`                                 | Use a folder from `error.context.candidates` as `cwd`, or ask the user to run `constellation init` in their own terminal, in the project root                   |
| `API_UNREACHABLE` | Network failure, or the wrong API address                                               | Check the network, `apiUrl` in `constellation.json` and `CONSTELLATION_API_URL`. If you change `apiUrl`, restart the MCP server                                 |

## Project

| Code                  | Cause                                                                                                             | Fix                                                                                                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PROJECT_NOT_INDEXED` | Constellation has no such project for this key: wrong `projectId`, wrong organization or never created            | Check `projectId` and the key's organization. If you change `projectId`, restart the MCP server. For a first index, ask the user, then run `constellation index --wait` |
| `BRANCH_NOT_FOUND`    | Reserved. A branch without an index returns empty results with `resultContext.reason` set to `branch_not_indexed` | Ask the user, then run `constellation index --wait` on the branch                                                                                                       |
| `STALE_INDEX`         | Reserved. Compare `asOfCommit` in the response with the current commit instead                                    | Ask the user, then run `constellation index --wait`                                                                                                                     |

## Query

| Code                   | Cause                                                                 | Fix                                                                                                                                                                                                                       |
| ---------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SYMBOL_NOT_FOUND`     | The symbol is misspelled, deleted or not in the index                 | Search with a shorter name with `api.searchSymbols()`. If the code is new, ask the user, then commit it and run `constellation index --wait`                                                                              |
| `FILE_NOT_FOUND`       | The path is wrong, or the file is not in the index                    | Use a path relative to the project root. If the file is new, ask the user, then commit it and run `constellation index --wait`                                                                                            |
| `TOOL_NOT_FOUND`       | The API doesn't offer this method                                     | See `api.listMethods()`. Update the MCP server if the method should exist                                                                                                                                                 |
| `VALIDATION_ERROR`     | A parameter is missing or invalid, or the code is too large           | See `api.help("methodName")`. `limit` can't be over 100                                                                                                                                                                   |
| `UNSUPPORTED_LANGUAGE` | The file's extension is not under `languages` in `constellation.json` | Query a file with a configured extension. Or ask the user, then add the extension, commit it, run `constellation index --full --wait` and restart the MCP server. Without `--full`, files that didn't change are left out |

## Execution

| Code                      | Cause                                                              | Fix                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EXECUTION_ERROR`         | A call in the code failed. Also reported when no access key is set | Read `error.message`. If it says "Configuration not initialized", ask the user to run `constellation auth` in their own terminal, then reopen the assistant from a new terminal: see "Access key and permissions" in the `constellation-troubleshooting` skill. Otherwise, check the method name, the parameters and the syntax |
| `EXECUTION_TIMEOUT`       | The code or a query took too long                                  | Lower `depth` or `limit`, or pass a longer `timeout` (up to 60000 ms)                                                                                                                                                                                                                                                           |
| `MEMORY_EXCEEDED`         | The code held too much data                                        | Lower `limit`, and keep only the fields you need                                                                                                                                                                                                                                                                                |
| `API_CALL_LIMIT_EXCEEDED` | The code made more than 50 `api` calls                             | Use one broader query instead of a loop, or split the work over several runs                                                                                                                                                                                                                                                    |

## Service

| Code                  | Cause                                                                      | Fix                                                                                                                                                                                                            |
| --------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RATE_LIMITED`        | Too many requests                                                          | Wait, then retry with fewer calls                                                                                                                                                                              |
| `SERVICE_UNAVAILABLE` | The service is temporarily down                                            | Wait and retry. Check https://status.constellationdev.io/                                                                                                                                                      |
| `INTERNAL_ERROR`      | An error in the code itself, such as a TypeError, or an unexpected failure | Read `error.message` and fix the code if that is the cause. A TypeError often means that `await` is missing before an `api` call. If the code is right, retry, and report the error to support if it continues |

## Shape of an error

Some apps show only the structured part of a failed call. There, `error` is just the message, and the other fields are in `errorDetails`, such as `errorDetails.code`.

```typescript
interface ErrorResponse {
  success: false;
  error: {
    code: string; // one of the codes above
    type: string; // error class, such as "AuthenticationError"
    message: string;
    recoverable: boolean; // true when the user or a retry can fix it
    guidance: string[]; // next steps, most useful first
    context?: { projectId?: string; branchName?: string; gitRoot?: string; candidates?: string[] };
    docs?: string; // documentation link
    suggestedCode?: string; // code to try next
    alternativeApproach?: { tool: string; description: string };
  };
  formattedMessage: string;
}
```
