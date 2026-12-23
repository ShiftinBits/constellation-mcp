---
name: impact-analysis
description: Use before renaming, moving, deleting or changing the signature of an existing function, class, type or file, even when the user has already said exactly what to change. Finds callers and dependents to update, including ones a text search misses, with the change's risk and public API exposure. Also use when the user asks "what would break if...", "what uses X" or "is X safe to remove". Skip it for purely additive changes.
---

# Impact Analysis

Use the `code_intel` tool to see what a code change affects before making it: the files and dependents involved, public API exposure and risk level. If the user hasn't named a symbol or file, ask which one to analyze.

## When to run

Run it when any of these apply:

- You are about to rename, move, delete or significantly modify a symbol
- You are about to change a function signature, class shape or exported interface
- You are considering removing code that looks unused
- You are planning a multi-file refactor and need a safe order
- The user asks "what uses X?", "what would break?" or "is X safe to remove?"

Skip it when the change only adds code: a new file or function that leaves existing exports alone.

## Run the analysis

Call the `code_intel` tool with this code:

```javascript
const symbolName = "TargetSymbol";
const filePath = "src/path/to/file.ts"; // "" if unknown

let target = { symbolName, filePath };
if (!filePath) {
  // A name alone is not enough: find the one symbol it refers to
  const { symbols } = await api.searchSymbols({ query: symbolName });
  const exact = symbols.filter((s) => s.name === symbolName);
  if (exact.length !== 1) {
    const candidates = exact.length ? exact : symbols;
    return { candidates: candidates.map(({ id, name, kind, filePath, line }) => ({ id, name, kind, filePath, line })) };
  }
  target = { symbolId: exact[0].id };
}
return await api.impactAnalysis({ ...target, depth: 3, excludeTests: false, excludeGenerated: false });
```

If it returns `candidates`, there was no single exact match. Pick the right one, or ask the user, then run the analysis with that candidate's `id`:

```javascript
return await api.impactAnalysis({ symbolId: "candidate-id", depth: 3, excludeTests: false, excludeGenerated: false });
```

An empty list means nothing in the index matches.

Keep `excludeTests: false` and `excludeGenerated: false`. Test files and generated files are left out by default, which makes the test counts read 0 and hides generated code that uses the symbol.

## Go wider

For a large refactor or a whole-file change, map the file as well:

```javascript
const filePath = "src/path/to/file.ts";
const [dependencies, dependents] = await Promise.all([
  api.getDependencies({ filePath, depth: 2 }),
  api.getDependents({ filePath, depth: 2, includeSymbols: true, limit: 100 }),
]);
return { dependencies, dependents };
```

When `dependents.pagination.hasMore` is true, request the dependents again with `offset: 100`, adding 100 for each further page, or say that the list is partial.

Indirect files come only from imports that Constellation could match to a file in the project. An import it can't match counts as an external package, or is in neither list. So in any language, `dependents.transitiveDependents` can miss files, and an empty list only means that none were found. Common causes are files in Go, Java, C# and Swift that use each other without an import that leads to a file, absolute imports in a Python `src/` layout, and TypeScript path aliases such as `src/*` without a `baseUrl`. `dependents.directDependents` and the analysis above also cover calls and references.

Before deleting code that looks unused, confirm that nothing refers to it:

```javascript
const symbolId = "symbol-id"; // `symbol.id` from the analysis
return await api.traceSymbolUsage({ symbolId });
```

`summary.totalUsages` should be 0. It doesn't count the classes that implement an interface or the code that depends on a type. For an interface or type, check `directDependents` in the analysis above as well: no entry should have a `relationshipType` other than `IMPORTS`. An `IMPORTS` entry only shows that a file imports the symbol's file.

Before deleting, search the whole codebase for the symbol's name, including its own file. The list can miss files, and an unused import or a re-export would break too.

## Find every place to update

Before a rename, move or signature change, list the usages as well. The analysis alone can miss some:

```javascript
const symbolId = "symbol-id"; // `symbol.id` from the analysis
return await api.traceSymbolUsage({ symbolId, limit: 100, offset: 0 });
```

While `summary.pageInfo.hasMore` is true, run it again with `offset` raised by 100.

Then search the whole codebase for the symbol's name, including its own file. Check every file in the `directUsages` of all pages, every file in the `directDependents` of the analysis and everything else the search finds.

When you move a whole file, there is no single symbol to trace. List the file's dependents as in "Go wider". Then search the whole codebase for the file's path, and for its name without the extension, because imports can be relative. For an `index` file, search for the folder's name too.

## Read the result

The tool puts what the code returned under `result`. Start with the risk level, then check the rest:

| Signal              | Field in `result`                                         | What it tells you                   |
| ------------------- | --------------------------------------------------------- | ----------------------------------- |
| Risk level          | `breakingChangeRisk.riskLevel`                            | `low`, `medium`, `high`, `critical` |
| Risk factors        | `breakingChangeRisk.factors[]`                            | Why the risk is at that level       |
| Recommendations     | `breakingChangeRisk.recommendations[]`                    | Suggested ways to lower it          |
| Affected files      | `summary.impactedFileCount`                               | How far the change reaches          |
| Direct dependents   | `directDependents[]`, `summary.directDependentCount`      | Where to look first                 |
| Public API exposure | `symbol.isExported`                                       | Outside consumers may break         |
| Test exposure       | `summary.testFileCount` and `summary.productionFileCount` | Whether tests would catch a mistake |

`breakingChangeRisk` is missing when the symbol isn't exported. Then count the `directDependents` whose `relationshipType` isn't `IMPORTS`, take the level from the file counts in the rule of thumb below, and give that number as the reason. An `IMPORTS` entry only shows that a file imports the symbol's file, so leave those entries out of the dependents you list. Say in the report that the scope and test counts include files that only import the symbol's file.

A public method of an exported class is usually marked as not exported too. Code outside the project may still use it, so say that when you report on one.

`directDependents` has one entry per file, however often that file uses the symbol. For a widely used symbol the list can be incomplete, and nothing in the result says so. `summary.directDependentCount` counts the same list.

A dependent whose `resolvedBy` is `name` or `exported-anywhere` was matched by name only. Confirm it with a text search before you rely on it.

As a rule of thumb:

- **Low**: fewer than 5 files, internal only, tests among the dependents. Go ahead.
- **Medium**: 5 to 15 files, or some public surface. Review the dependents before changing anything.
- **High**: more than 15 files, exported API, or no affected test files. Update every dependent in the same change and suggest tests.
- **Critical**: core infrastructure, security-related code or a hub module. Update every dependent in the same change and suggest a staged migration.

## Report

1. **Symbol**: name, kind and location
2. **Risk**: the level and a one-sentence reason
3. **Scope**: affected files, direct dependents, and whether the symbol is exported
4. **Dependents**: the first 5 to 10 direct dependents
5. **Tests**: affected test files against production files
6. **Next step**: one concrete action, such as proceed, review the listed files, split the change or add tests first

For high or critical risk, lead with the warning and suggest a safer order of changes.

## After the analysis

The analysis informs the change; it does not replace it. If the user already asked for the change, don't stop to ask for confirmation: follow "Find every place to update", make the change, and give the report with the result. Stop after the report only when the user asked for an assessment.

## If the call fails

| Failure                                                                                        | What to do                                                                                                        |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| The tool can't be called                                                                       | Search for the symbol as text and say the result is incomplete, because it misses indirect and dynamic references |
| `AUTH_ERROR`, `PROJECT_NOT_INDEXED`, or `EXECUTION_ERROR` with "Configuration not initialized" | Mention the error briefly, suggest the `constellation-troubleshooting` skill, then fall back to a text search     |
| `SYMBOL_NOT_FOUND`                                                                             | The symbol may be renamed, deleted or misspelled. Check the file path, or search with a shorter name              |

A partial assessment from a text search is better than none.

## Related skills

- For one file's imports and dependents, use the `dependency-analysis` skill.
- To look for unused exports, use the `dead-code` skill.
