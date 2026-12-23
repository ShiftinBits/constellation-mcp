---
name: dead-code
description: Use to find dead code, unused or orphaned exports, and functions, classes, types or variables that nothing refers to, before a cleanup. Triggers include "find dead code", "what code is never used" and "find unused functions". Not for searching literal text.
---

# Dead Code

Find exported code that nothing in the codebase imports or uses, with the `code_intel` tool.

## Find unused exports

To check one kind of symbol, set `kind` to `function`, `class`, `type`, `interface`, `constant` or `variable`. `variable` includes constants. Leave it empty to check every kind. Call the `code_intel` tool with this code:

```javascript
const kind = "";
const kinds = kind === "variable" ? ["variable", "constant"] : [kind];
return await api.findOrphanedCode({ ...(kind ? { filterByKind: kinds } : {}), limit: 100 });
```

The result is one page of up to 100 symbols. `summary.totalOrphanedSymbols` is the full count. When `pagination.hasMore` is true, call again with `offset` set to `pagination.nextOffset`, or say that the list is partial.

## Files that are never checked

An unused export in one of these files is not listed:

- Test files
- Entry points: `{index,main,server,cli,app,start}.{ts,js,mjs,cjs}` in any folder, and scripts in `bin/` folders
- Everything in folders that frameworks usually load by themselves, such as `tools/`, `plugins/`, `handlers/`, `commands/`, `middleware/`, `routes/`, `controllers/`, `processors/`, `workers/`, `guards/`, `interceptors/`, `pipes/` and `filters/`

The folder names count only inside another folder: `src/tools/` is skipped, but a `tools/` folder at the top of the project is checked.

## Report

1. **Summary**: the total number of unused exports. Break it down by kind only when `pagination.hasMore` is false, because you can only count the symbols you received
2. **Files**: group `orphanedSymbols` by `filePath`, with the files that have the most first (up to 20)
3. **Symbols**: for each file, the name and kind of each symbol. There is no start line; `lineEnd` is present when known
4. **Whole files**: anything in `orphanedFiles`, which nothing imports. The list stops at 50 files. When `summary.filesTruncated` is true, say so and give the full count from `summary.totalOrphanedFiles`

Then add this advice:

- Review each one before removing it. Entry points, dynamic imports and exports meant for other projects can look unused.
- Start with files that have several unused exports.
- Some files are never checked, so the list may not be complete. Name the ones that matter in this project.

If both lists are empty, check `resultContext.reason` in the tool's response. `no_matches` means there are no unused exports in the files that were checked. Say it that way. `branch_not_indexed` means the branch has no index yet, so nothing was checked.

## Confirm before deleting

Check each symbol you plan to delete:

```javascript
const symbolId = "symbol-id"; // `symbolId` from the list
return await api.traceSymbolUsage({ symbolId });
```

`summary.totalUsages` should be 0. It doesn't count the classes that implement an interface or the code that depends on a type, so check an interface or type with this code as well:

```javascript
const symbolId = "symbol-id"; // `symbolId` from the list
return await api.impactAnalysis({ symbolId, excludeTests: false, excludeGenerated: false });
```

No entry in `directDependents` should have a `relationshipType` other than `IMPORTS`. An `IMPORTS` entry only shows that a file imports the symbol's file.

Before deleting, search the whole codebase for the symbol's name, including its own file. The list can miss files, and an unused import or a re-export would break too.

For the wider effect of a removal, use the `impact-analysis` skill.

## If the call fails

For `AUTH_ERROR`, `PROJECT_NOT_INDEXED`, and `EXECUTION_ERROR` with the message "Configuration not initialized", use the `constellation-troubleshooting` skill, because the steps in `error.guidance` aren't enough for these.

For any other error, report `error.code`, `error.message` and the first useful step in `error.guidance`. If the cause is unclear, use the same skill.
