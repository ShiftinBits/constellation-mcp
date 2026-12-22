---
name: constellation-get-started
description: Use to set up Constellation in a project, or when the access key is missing, constellation.json is missing or the project has never been indexed. Covers installing the CLI, signing in, creating the project configuration, indexing and checking the result. Not for code search or analysis.
---

# Get Started with Constellation

Walk the user through these steps in order. Skip any that are already done.

1. Install the CLI with `npm install -g @constellationdev/cli`, or run it on demand with `npx @constellationdev/cli`.
2. Run `constellation auth` to sign in. It stores the access key in the `CONSTELLATION_ACCESS_KEY` environment variable. A valid key starts with `ak:`.
3. In the project root, run `constellation init` to create `constellation.json`.
4. Commit `constellation.json`, then run `constellation index`. It needs a clean working tree and the branch named in `constellation.json`.
5. Restart the MCP server so it picks up the new key.
6. Check the setup with the `constellation-status` skill.

## If the key is still missing

A program only sees environment variables that were set before it started. Open a new terminal, or fully quit and reopen a desktop app, after running `constellation auth`.

Never print the key or paste it into a chat, a file or a commit.

## If a step fails

For any error code, use the `constellation-troubleshooting` skill.
