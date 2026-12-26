---
name: architecture-overview
description: Use to explain how a codebase is structured, or to get oriented in an unfamiliar project. Covers its size, languages, most connected files and main packages. Triggers include "explain the architecture", "how is this project structured" and "what languages are used". Not for searching literal text.
---

# Architecture Overview

Give the user a quick mental model of the codebase with the `code_intel` tool.

## Get the overview

Call the `code_intel` tool with this code:

```javascript
return await api.getArchitectureOverview({});
```

If `metadata.totalFiles` is 0, the branch has not been indexed. Say so. If `apiUrl` in `constellation.json` or `CONSTELLATION_API_URL` names a server other than `https://api.constellationdev.io`, don't run the index yourself: see "Access key and permissions" in the `constellation-troubleshooting` skill. Otherwise, suggest running `constellation index`.

## Report

The tool puts these fields under `result`:

1. **Project**: `metadata.primaryLanguage`, `metadata.totalFiles` and `structure.symbols.total`
2. **Languages**: `language`, `fileCount` and `percentage` for each entry in `metadata.languages`
3. **Symbols**: the ten most common kinds in `structure.symbols.byKind` with their counts, and `structure.symbols.exported`
4. **Hotspots**: `path`, `incomingCount` and `outgoingCount` for each of `dependencies.internal.mostConnectedFiles`. These are the hub files, and only the top five
5. **Packages**: `name` and `usageCount` for each of `dependencies.external.topPackages`, which holds only the ten most used
6. **Observations**, if useful: mostly functions or mostly classes, how the languages are split, or many connections through a few files

Keep it short and easy to scan.

## If the call fails

For `AUTH_ERROR` and `PROJECT_NOT_INDEXED`, use the `constellation-troubleshooting` skill, because the steps in `error.guidance` aren't enough for these.

For any other error, report `error.code`, `error.message` and the first useful step in `error.guidance`. If the cause is unclear, use the same skill.
