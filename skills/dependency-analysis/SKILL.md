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
return { dependencies, cycles: circular.cycles };
```

### Report the imports

1. **Summary**: how many internal files and external packages it uses. Both lists can name the same one several times, so count each file and package once
2. **Internal**: each entry in `dependencies.directDependencies` with a `filePath`, and its `importedSymbols`
3. **External**: the names in `dependencies.packages`
4. **Cycles**: for each entry in `cycles`, its `severity` and the path in `files`. If there are none, say "no cycles of up to 6 files". If there are 50, say that there may be more

`dependencies.transitiveDependencies` holds the files reached indirectly. Direct imports come in one response, while the indirect ones go two levels deep and stop at 500 files. Present any cycle as a problem to fix.

## Longer cycles

The search covers cycles of up to 6 files, because longer ones can take much longer to find in a large project. If the user asks specifically about circular dependencies, you may run it once more with `maxCycleLength: 10`. Then say "up to 10 files" instead of "up to 6 files".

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

Report `error.code`, `error.message` and the first useful step in `error.guidance`. For anything unclear, use the `constellation-troubleshooting` skill.
