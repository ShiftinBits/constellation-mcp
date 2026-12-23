# Changelog

All notable changes to `@constellationdev/mcp` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Agent skills in `skills/`, shipped in the package: impact analysis, dependency analysis, dead
  code, architecture overview, status, troubleshooting and first-time setup. The server can serve
  them through the MCP skills extension. This is off by default: `--skills` turns it on, and
  `--no-skills` turns it off and wins if both are given.
- `scripts/export-skills.mjs` generates each plugin's copies of the skills, and checks them with
  `--check`.
- Failed `code_intel` calls now have `errorDetails` in `structuredContent`: the whole `error` object
  of the text content, with `code`, `guidance` and `context`. Some clients, such as Codex, show the
  model only the structured part, which had just the message. `error` is still the message string.
- Per-method type summaries and the Code Mode guide now document the optional edge provenance
  fields on `traceSymbolUsage` direct usages, `getCallGraph` callers/callees and `impactAnalysis`
  dependents: `resolvedBy` (how the edge was resolved, from `lsp` down to a bare `name` match) and
  `source` (`extractor` or `lsp`). The guide tells agents to treat `name` and `exported-anywhere`
  edges as guesses. Requires `@constellationdev/types` 1.5.0.
- The access key is read from the private file `~/.constellation/credentials.json` when
  `CONSTELLATION_ACCESS_KEY` is missing, empty or an unexpanded placeholder: `${...}`,
  `$CONSTELLATION_ACCESS_KEY` or the bare name `CONSTELLATION_ACCESS_KEY`. A file saved while the
  server is running needs no restart. A key from the file is only sent to the default API address or
  the one in `CONSTELLATION_API_URL`, never to a custom `apiUrl` in `constellation.json`.

### Changed

- Updated `@modelcontextprotocol/server` to 2.6.0.
- `api.getCallGraph` inline help, per-method type summary (`constellation://types/api/getCallGraph`),
  and Code Mode guide examples now use the canonical `direction: 'incoming' | 'outgoing' | 'both'`
  enum exclusively. Deprecated values `'callers'` and `'callees'` continue to work end-to-end
  for one release (the Core executor logs a deprecation warning when they are seen).
  Response field keys `callers` and `callees` are unchanged.
- A missing access key now returns `AUTH_ERROR` instead of `EXECUTION_ERROR`. `AUTH_ERROR`,
  `NOT_CONFIGURED` and the startup output name the key source, or why the key file was refused, and
  name a custom `apiUrl` before they advise a key for it.

### Fixed

- `api.getCapabilities()` no longer reports `isIndexed: true` (with every feature enabled) for a
  registered but never-indexed branch. A successful architecture overview with 0 files now returns
  `isIndexed: false` and the `constellation index` guidance, matching Core's definition.
- `api.getCapabilities()` no longer reports a failed check, such as a query timeout, as "Project not
  indexed". `limitations` now says "Unable to check capabilities" with the error from the API. The
  `suggestedCode` of `PROJECT_NOT_INDEXED` returns `limitations` instead of always saying "Project not
  indexed".
- `api.getCapabilities()` now returns `lastIndexedAt` for indexed projects. It was read from the
  overview payload, where Core never sets it, instead of the response metadata.

### Deprecated

- `api.getCallGraph` direction values `'callers'` and `'callees'`. Migrate to `'incoming'`
  and `'outgoing'`; the aliases will be removed in a future release.
