---
name: dependency-analysis
description: Use to find what a file imports, what depends on a file, or whether it is part of a circular dependency. Triggers include "what does X import", "what depends on X", "what uses this file", "show me the dependency graph" and "are there circular dependencies". Not for searching literal text.
---

# Dependency Analysis

Map a file's imports and dependents with the `code_intel` tool. If the user hasn't named a file, ask which one to analyze. File paths are relative to the project root.

## What the file imports

Call the `code_intel` tool with this code:

```javascript
const filePath = "src/path/to/file.ts";
const [dependencies, circular] = await Promise.all([
  api.getDependencies({ filePath, depth: 2, includePackages: true, includeSymbols: true }),
  api.findCircularDependencies({ filePath, maxCycleLength: 6 }),
]);
let cycles = circular.cycles;
if (cycles.length === 0) {
  // The search may have stopped before it reached this file: a shorter one gets further
  const short = await api.findCircularDependencies({ filePath, maxCycleLength: 3 });
  cycles = short.cycles;
}
return { dependencies, cycles };
```

### Report the imports

1. **Summary**: how many internal files and external packages it uses. Both lists can name the same one several times, so count each file and package once
2. **Internal**: each entry in `dependencies.directDependencies` with a `filePath`, and its `importedSymbols`
3. **External**: the names in `dependencies.packages`
4. **Cycles**: for each entry in `cycles`, its `severity` and the path in `files`. If the list is empty, say "none found (up to 6 files)", not that there are no cycles. If there are 50, say that there may be more

`dependencies.transitiveDependencies` holds the files reached indirectly. Direct imports come in one response, while the indirect ones go two levels deep and stop at 500 files. Present any cycle as a problem to fix.

## What the lists cover

Cycles, internal files and indirect files come only from imports that lead to a file. In Go, Java, C# and Swift, files often use each other without such an import, so for these languages an empty list proves nothing. Say so when you report one. `directDependents` also covers calls and references.

## Longer cycles

The search covers cycles of up to 6 files, because longer ones can take much longer to find in a large project. In a project with many cycles, a search can stop before it reaches this file, and the response doesn't say so. That is why the code searches again for cycles of up to 3 files when it finds none, and why an empty list only means that none were found.

If the user asks specifically about circular dependencies, you may run the code once more with `maxCycleLength: 10` instead of 6. Then say "up to 10 files" instead of "up to 6 files". The longer search can stop even earlier, so if it finds none, still report the cycles you found before.

A search returns at most 50 cycles, the longest first, so with 50 the shorter ones may be missing.

## What depends on the file

When the user asks the reverse question, call the `code_intel` tool with this code:

```javascript
const filePath = "src/path/to/file.ts";
return await api.getDependents({ filePath, depth: 2, includeSymbols: true, limit: 100 });
```

### Report the dependents

1. **Summary**: how many files depend on this one
2. **Dependents**: each entry in `directDependents`, with the `usedSymbols` it takes from this file
3. **Indirect**: the files in `transitiveDependents`, if any. They go two levels deep and stop at 500 files
4. **Note**: suggest reviewing these files before changing this one

## Files with many dependents

Dependents come up to 100 at a time: `pagination.total` is the full count, and when `pagination.hasMore` is true, call again with `offset: 100`, adding 100 for each further page, or say that the list is partial.

## If the call fails

For `AUTH_ERROR`, `PROJECT_NOT_INDEXED`, and `EXECUTION_ERROR` with the message "Configuration not initialized", use the `constellation-troubleshooting` skill, because the steps in `error.guidance` aren't enough for these.

For any other error, report `error.code`, `error.message` and the first useful step in `error.guidance`. If the cause is unclear, use the same skill.
