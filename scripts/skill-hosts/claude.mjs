/**
 * Claude Code plugin. Two skills Claude picks itself, plus six that only the
 * user runs as `/constellation:<name>`. Those take the queries from the shared
 * skills and add arguments and the plugin's report layouts.
 */

import {
	renameRestarts,
	renameSkillReferences,
	replaceOnce,
} from './shared-skill.mjs';

const TOOL = 'mcp__plugin_constellation_constellation__code_intel';
const BRAND = '✦ >_CONSTELLATION://CODE_INTEL';

const REFERENCES = {
	'constellation-status': '`/constellation:diagnose`',
	'constellation-troubleshooting': 'the `constellation-troubleshooting` skill',
	'dead-code': '`/constellation:unused`',
	'dependency-analysis': '`/constellation:deps`',
	'impact-analysis': 'the `impact-analysis` skill',
};

// Without this, reopening the terminal app starts a new conversation
const CONTINUE =
	'continues this conversation (in a terminal: `claude --continue` in the same folder)';

// No usable key and a rejected one have the same code
const NO_KEY = '`AUTH_ERROR` with `[MISSING]` in `error.guidance[0]`';
const REJECTED_KEY = 'Any other `AUTH_ERROR`';
// Comes first, because either of them can also have a custom address
const CUSTOM_ADDRESS =
	'`AUTH_ERROR` with `Custom address` in `error.guidance[0]`';
const CUSTOM_ADDRESS_LINE =
	'✗ AUTH_ERROR · This project sends requests to <the address in that line> · only if you trust that address, set CONSTELLATION_ACCESS_KEY to a key from that server in one terminal, then reopen Claude Code from that same terminal';
// The server may find the new key by itself. If not, Claude Code still passes
// on the environment it was started with
const NEW_KEY =
	'const auth, then try again. If the error comes back, reopen Claude Code from a new terminal';
const AUTH_LINE = `✗ AUTH_ERROR · Your access key wasn't accepted · ${NEW_KEY}`;
const AUTHZ_LINE =
	"✗ AUTHZ_ERROR · Your access key can't be used for this project · check the project and the key at app.constellationdev.io";
const UNKNOWN_PROJECT_LINE =
	"✗ PROJECT_NOT_INDEXED · Constellation doesn't know this project · check projectId in constellation.json and your organization access";
const UNREACHABLE_LINE =
	"✗ API_UNREACHABLE · Constellation's API can't be reached · check your network and the apiUrl in constellation.json";
const NO_KEY_LINE = `✗ AUTH_ERROR · No usable access key was found · ${NEW_KEY}`;

// The plain command would use the default service, or the wrong key
const CUSTOM_SERVER =
	'`apiUrl` in `constellation.json` or `CONSTELLATION_API_URL` names a server other than `https://api.constellationdev.io`';
const NOT_INDEXED_LINE = "⚠ This branch hasn't been indexed yet · const index";
const NOT_INDEXED_CUSTOM_LINE =
	'⚠ This branch hasn\'t been indexed yet · this project uses a custom address · ask Claude to follow "Access key and permissions" in the constellation-troubleshooting skill';
const REPORT_NOT_INDEXED = `first read \`apiUrl\` in \`constellation.json\`, then report \`${NOT_INDEXED_CUSTOM_LINE}\` under the brand line if ${CUSTOM_SERVER}, and \`${NOT_INDEXED_LINE}\` if not`;

const NEXT_STEP =
	"the first command in `error.guidance` (written with the CLI's `const` shorthand, as in `const auth`)";

const ON_ERROR = `**If the call fails**, report it under the brand line as \`✗ <error.code> · <headline> · <next step>\`: the headline is \`error.message\` without its \`[CODE]\` prefix, the next step ${NEXT_STEP}, with any other guidance indented below.

For these errors the guidance isn't enough, so report exactly this line instead, using the first one that fits:

- ${CUSTOM_ADDRESS}: \`${CUSTOM_ADDRESS_LINE}\`
- ${NO_KEY}: \`${NO_KEY_LINE}\`
- ${REJECTED_KEY}: \`${AUTH_LINE}\`
- \`PROJECT_NOT_INDEXED\`: \`${UNKNOWN_PROJECT_LINE}\``;

/** A layout: the brand line for `topic`, then the given lines. */
const layout = (topic, ...lines) =>
	['```', `${BRAND} · ${topic}`, ...lines, '```'].join('\n');

/** A skill only the user can start, which calls the tool directly. */
const userSkill = ({ from, description, args, omits, body }) => ({
	from,
	omits,
	frontmatter: [
		`description: ${description}`,
		...(args ?? []),
		`allowed-tools: ${TOOL}`,
		'disable-model-invocation: true',
		'disallowed-tools: Skill',
	].join('\n'),
	body: (skill) =>
		`**IMPORTANT: Do NOT invoke any skills or other commands. Directly call the MCP tool specified below.**\n\n${body(skill)}`,
});

const architecture = userSkill({
	from: 'architecture-overview',
	description: 'Get a high-level overview of the codebase architecture',
	omits: ['If the call fails'],
	body: ({
		code,
		content,
	}) => `Retrieve a high-level architectural overview of the codebase.

Call the \`code_intel\` tool with this code:

${code('Get the overview')}

If \`metadata.totalFiles\` is 0, the branch has not been indexed: ${REPORT_NOT_INDEXED}.

**Present the following**, starting with the brand line (values on one row joined with \` · \`):

${layout(
	'architecture',
	'<primaryLanguage> · <totalFiles> files · <symbols.total> symbols',
	'Languages',
	'  • <language> · <fileCount> files · <percentage>%',
	'Symbols',
	'  • <kind> · <count>',
	'Hotspots',
	'  • <path> · <incomingCount> in · <outgoingCount> out',
	'Packages',
	'  • <package>',
)}

${content('Report')}

${ON_ERROR}`,
});

const deps = userSkill({
	from: 'dependency-analysis',
	description: 'Analyze dependencies for a file or symbol',
	args: ['argument-hint: "<file-path> [--reverse]"', 'arguments: path flag'],
	omits: ['If the call fails'],
	body: ({ code, content }) => {
		const query = (heading) =>
			replaceOnce(code(heading), '"src/path/to/file.ts"', '"$path"');
		return `Analyze dependencies for the specified file.

**Arguments:**

- $path: File path (required)
- $flag: Optional "--reverse" or "-r" flag to show what depends ON this file

If no file path is provided, ask the user what file they want to analyze.

**For dependencies (default, when $flag is not "--reverse" or "-r"):**

Call the \`code_intel\` tool with this code:

${query('What the file imports')}

Present, starting with the brand line (values on one row joined with \` · \`):

${layout(
	'deps',
	'<file-path> · <n> internal · <m> external',
	'Internal',
	'  • <file> · <symbols imported from it>',
	'External',
	'  • <package>',
	'Cycles       ✓ none found (up to 6 files)',
)}

1. **Summary**: count of internal vs external dependencies, on the line under the brand line. Both lists can name the same one several times, so count each file and package once
2. **Internal**: each entry in \`dependencies.directDependencies\` with a \`filePath\`, and its \`importedSymbols\`
3. **External**: the names in \`dependencies.packages\`, without the project's own code: see "What the lists cover"
4. **Cycles**: for each entry in \`cycles\` \`✗ <severity> · a.ts ▸ b.ts ▸ a.ts\` (the path in \`files\`). If the list is empty, \`✓ none found (up to 6 files)\`: don't say that there are no cycles. Otherwise say that there may be more, even with fewer than 50: in a project with many cycles, any list can be incomplete

Direct imports come in one response, while the indirect ones in \`dependencies.transitiveDependencies\` go two levels deep and stop at 500 files.

**What the lists cover.** ${content('What the lists cover')}

${content('Longer cycles')}

**For dependents (when $flag is "--reverse" or "-r"):**

Call the \`code_intel\` tool with this code:

${query('What depends on the file')}

Present, starting with the brand line (values on one row joined with \` · \`):

${layout(
	'deps',
	'<file-path> · <n> dependent files',
	'Dependents',
	'  • <file> · <symbols it imports from this file>',
	'ℹ Review these files before changing <file-path>.',
)}

1. **Summary**: how many files depend on this one, on the line under the brand line
2. **Dependents**: each entry in \`directDependents\`, with the \`usedSymbols\` it takes from this file
3. **Note**: suggest reviewing these files if planning changes

${content('Files with many dependents')}

Highlight any circular dependencies as potential issues to address.

${ON_ERROR}`;
	},
});

const impact = userSkill({
	from: 'impact-analysis',
	description: 'Analyze the impact of changing a symbol or file',
	args: [
		'argument-hint: "<symbol-name> [file-path]"',
		'arguments: symbol path',
	],
	omits: [
		'When to run',
		'Go wider',
		'Find every place to update',
		'Read the result',
		'Report',
		'After the analysis',
		'If the call fails',
		'Related skills',
	],
	body: ({ content }) => `Analyze the impact of changing the specified symbol.

**Arguments:**

- $symbol: Symbol name (required)
- $path: File path (optional, helps disambiguate)

If no symbol name is provided, ask the user what symbol they want to analyze.

${replaceOnce(
	replaceOnce(content('Run the analysis'), '"TargetSymbol"', '"$symbol"'),
	'"src/path/to/file.ts"; // "" if unknown',
	'"$path";',
)}

**If successful**, report in this layout, starting with the brand line. Values on one row are joined with \` · \`:

${layout(
	'impact',
	'<name> · <kind> · <filePath>:<line>',
	'Risk         <risk> · <one-line rationale>',
	'Scope        <impactedFileCount> files · <directDependentCount> direct dependents · <exported | not exported>',
	'Tests        <testFileCount> test files · <productionFileCount> production files',
	'Dependents',
	'  • <name> · <kind> · <filePath>:<line>   (top 10 from directDependents)',
	'Recommendations',
	'  • <each of breakingChangeRisk.recommendations>',
)}

- **Symbol**: name, kind and location from \`symbol\`
- **Risk**: \`breakingChangeRisk.riskLevel\` as a glyph and an uppercase word: \`✓ LOW\`, \`⚠ MEDIUM\`, \`✗ HIGH\`, \`✗ CRITICAL\`, with the rationale from \`breakingChangeRisk.factors\`. \`breakingChangeRisk\` is missing when the symbol isn't exported. Then count the \`directDependents\` whose \`relationshipType\` isn't \`IMPORTS\`, take the level from that number (fewer than 5 is low, 5 to 15 medium, more than 15 high) and give it as the rationale. A public method of an exported class is usually marked as not exported too: say that code outside the project may still use it
- **Scope**: \`summary.impactedFileCount\`, \`summary.directDependentCount\` and \`symbol.isExported\`. When the symbol isn't exported, say that the scope and test counts include files that only import the symbol's file
- **Tests**: \`summary.testFileCount\` and \`summary.productionFileCount\`
- **Dependents**: one entry per file. For a widely used symbol the list can be incomplete, so say that. When the symbol isn't exported, leave out the \`IMPORTS\` entries, which only show that a file imports the symbol's file
- **Recommendations**: leave the heading out when there are none

**If high or critical risk**, emphasize caution and suggest reviewing dependents before making changes.

${ON_ERROR}`,
});

const unused = userSkill({
	from: 'dead-code',
	description: 'Find orphaned/dead code that is exported but never imported',
	args: [
		'argument-hint: "[kind: function|class|type|interface|constant|variable]"',
	],
	omits: ['Report', 'Confirm before deleting', 'If the call fails'],
	body: ({
		code,
		content,
	}) => `Find exported code that is never imported or used anywhere in the codebase.

**Arguments:**

- $ARGUMENTS: Optional filter by symbol kind (function, class, type, interface, constant, variable), as "--kind function" or just "function". "variable" includes constants

Call the \`code_intel\` tool with this code:

${replaceOnce(
	code('Find unused exports'),
	'const kind = "";',
	'const kind = "$ARGUMENTS".trim().replace(/^(?:--kind|-k)\\s+/, "");',
)}

**Files that are never checked.** ${content('Files that are never checked')}

**If orphaned code is found**, present, starting with the brand line (values on one row joined with \` · \`):

${layout(
	'unused',
	'<total> unused exports · <n> function · <n> class · ...   (kinds only for a complete list)',
	'<file> · <count>',
	'  • <name> · <kind> · line <lineEnd>',
)}

1. **Summary**: \`summary.totalOrphanedSymbols\`, broken down by kind (function, class, etc.). If \`pagination.hasMore\` is true, leave out the counts per kind and say that the list shows the first 100
2. **Files with Most Orphans**: group \`orphanedSymbols\` by file, sorted by count (show top 20)
3. **For Each File**: the symbol names and kinds. Results carry no start line; show \`line <lineEnd>\` only when \`lineEnd\` is present

**Recommendations to include:**

- Review each orphaned export to confirm it's truly unused
- Some may be entry points or dynamically imported
- Consider removing confirmed dead code to reduce maintenance burden
- Focus on files with multiple orphans first
- Some files are never checked, so the list may not be complete. Name the ones that matter in this project

**If no orphans are found**, check \`resultContext.reason\`. For \`branch_not_indexed\`, ${REPORT_NOT_INDEXED}. For any other reason, report \`✓ No unused exports in the files that were checked\`.

${ON_ERROR}`,
});

const status = userSkill({
	from: 'constellation-status',
	description: 'Check Constellation API connectivity and authentication status',
	omits: ['Full check', 'Report'],
	body: ({
		code,
	}) => `Check the Constellation API connection status. Call the \`code_intel\` tool with this code:

${code('Quick check')}

Start the reply with the line \`${BRAND} · status\`. Statuses are a glyph and a lowercase word (\`✓ ok\`, \`⏱ <word>\` in progress, \`⚠ <word>\` a warning, \`✗ <word>\`, \`·\` for not checked), and fields on one line are joined with \` · \`.

**If successful** (\`result.pong\` is \`true\`), report:

${layout(
	'status',
	'Connection   ✓ ok',
	'Auth         ✓ ok',
	"ℹ Run /constellation:diagnose to check the project's index.",
)}

**If the response has an error**, report it under the brand line, using the first row that fits:

| Error Code | Line |
|------------|------|
| ${CUSTOM_ADDRESS} | \`${CUSTOM_ADDRESS_LINE}\` |
| ${NO_KEY} | \`${NO_KEY_LINE}\` |
| ${REJECTED_KEY} | \`${AUTH_LINE}\` |
| \`AUTHZ_ERROR\` | \`${AUTHZ_LINE}\` |
| \`PROJECT_NOT_INDEXED\` | \`${UNKNOWN_PROJECT_LINE}\` |
| \`API_UNREACHABLE\` | \`${UNREACHABLE_LINE}\` |
| Other codes | \`✗ <error.code> · <error.message without its [CODE] prefix> · <next step>\`, where the next step is ${NEXT_STEP}, with any other guidance indented below |
| Missing error object | \`✗ INVALID_RESPONSE · Unexpected response structure · run /constellation:diagnose\`, then the raw result |

**If the tool call fails entirely**, report:

${layout(
	'status',
	"✗ MCP_UNAVAILABLE · The Constellation MCP server isn't connected · restart Claude Code or run /constellation:diagnose",
)}

Keep the response brief and actionable.`,
});

/** The four rows of the health check, then an optional message. */
const health = (server, api, auth, index, ...message) =>
	layout(
		'diagnose',
		`MCP server   ${server}`,
		`API          ${api}`,
		`Auth         ${auth}`,
		`Index        ${index}`,
		...(message.length > 0 ? ['', ...message] : []),
	);
const OK = '✓ ok';
const NOT_CHECKED = '· not checked';

const diagnose = userSkill({
	from: 'constellation-status',
	description:
		'Quick health check for Constellation connectivity and authentication',
	omits: ['Quick check', 'Report'],
	body: ({
		code,
	}) => `Run a quick Constellation health check. Call the \`code_intel\` tool with this code:

${code('Full check')}

**Interpret the response and report.** Start with the line \`${BRAND} · diagnose\`, then one row per field. Statuses are a glyph and a lowercase word (\`✓ ok\`, \`⏱ <word>\` in progress, \`⚠ <word>\` a warning, \`✗ <word>\`, \`· not checked\`); values on one row are joined with \` · \`. An error is one line, \`✗ CODE · headline · next step\`, under the rows.

### If the tool call FAILS ENTIRELY (timeout, connection error, MCP not found):

${health(
	'✗ unreachable',
	NOT_CHECKED,
	NOT_CHECKED,
	NOT_CHECKED,
	"✗ MCP_UNAVAILABLE · The Constellation MCP server isn't connected · restart Claude Code",
	"  Check that npm can run the server version set in the plugin's .mcp.json (the one place the version is set)",
)}

### If \`result.isIndexed\` is true:

${health(OK, OK, OK, '✓ ok · <fileCount> files · <symbolCount> symbols · <supportedLanguages>')}

If \`result.partialIndex\` is present, show the index as \`⚠ partial\` instead of \`✓ ok\` and add the last line of \`result.limitations\`.

### If \`result.isIndexed\` is false and \`result.limitations\` contains "Project not indexed":

First read \`apiUrl\` in \`constellation.json\`. If ${CUSTOM_SERVER}:

${health(OK, OK, OK, '⚠ not indexed', NOT_INDEXED_CUSTOM_LINE)}

Otherwise:

${health(OK, OK, OK, '⚠ not indexed', NOT_INDEXED_LINE)}

### If \`result.isIndexed\` is false for any other reason:

The check itself failed, so don't suggest indexing.

${health(
	OK,
	OK,
	OK,
	NOT_CHECKED,
	"⚠ The index couldn't be checked · <the text in result.limitations> · try again later",
)}

### If the response has an error, check \`error.code\` and use the first one that fits:

**${CUSTOM_ADDRESS}:**

${health(OK, NOT_CHECKED, '⚠ custom address', NOT_CHECKED, CUSTOM_ADDRESS_LINE)}

**${NO_KEY}:**

${health(OK, NOT_CHECKED, '✗ missing', NOT_CHECKED, NO_KEY_LINE)}

**${REJECTED_KEY}:**

${health(OK, OK, '✗ error', NOT_CHECKED, AUTH_LINE)}

**AUTHZ_ERROR:**

${health(OK, OK, '✗ denied', NOT_CHECKED, AUTHZ_LINE)}

**PROJECT_NOT_INDEXED:**

${health(OK, OK, OK, '⚠ unknown project', UNKNOWN_PROJECT_LINE)}

**API_UNREACHABLE:**

${health(
	OK,
	'✗ unreachable',
	NOT_CHECKED,
	NOT_CHECKED,
	UNREACHABLE_LINE,
	'  Self-hosted: make sure the API is running at the configured URL',
)}

**Other errors:**

${health(
	OK,
	NOT_CHECKED,
	NOT_CHECKED,
	NOT_CHECKED,
	'✗ <error.code> · <error.message without its [CODE] prefix> · <next step>',
	'  <any other error.guidance lines, one per line>',
)}

The next step is ${NEXT_STEP}.

Keep the response brief and actionable.`,
});

const impactAnalysis = {
	from: 'impact-analysis',
	frontmatter: `name: impact-analysis
description: Use before renaming, moving, deleting or changing the signature of an existing function, class, type or file, even when the user has already said exactly what to change. Finds callers and dependents to update, including ones a text search misses, with the change's risk and public API exposure.
when_to_use: Trigger as the first step of a rename, refactor, move, delete or signature change ("rename X to Y and update its callers", "move this to another file", "change this function's parameters"), and when the user asks "what would break if...", "what uses X", "is X safe to remove", or wants the risk of a refactor. Skip it for purely additive changes.
allowed-tools: ${TOOL}`,
	body: ({ withSections }) =>
		withSections({
			Report: `Start with the brand line and join values on one row with \` · \`:

${layout(
	'impact',
	'<name> · <kind> · <filePath>:<line>',
	'Risk         ⚠ MEDIUM · <one-sentence rationale>',
	'Scope        <N> files · <M> direct dependents · <exported | not exported>',
	'Tests        <testFileCount> test files · <productionFileCount> production files',
	'Dependents',
	'  • <name> · <kind> · <filePath>:<line>',
	'Next         <proceed | review the listed files | stage in N steps | add tests first>',
)}

Show the risk as a glyph and an uppercase word (\`✓ LOW\`, \`⚠ MEDIUM\`, \`✗ HIGH\`, \`✗ CRITICAL\`) and list the first 5 to 10 direct dependents.

Report a failed call as \`✗ CODE · headline · next step\`, for example \`${AUTH_LINE}\`.

For high or critical risk, lead with the warning and suggest a safer change order.`,
			'Related skills': `- The plugin's \`impactGate\` option (off by default) checks a file's impact automatically before Claude edits it; set it with \`/config\`
- \`/constellation:impact <symbol> [file-path]\`: the same analysis as a command
- \`/constellation:deps <file-path>\`: dependency-only view
- \`/constellation:unused\`: proactive dead-code scan`,
		}),
};

const troubleshooting = {
	from: 'constellation-troubleshooting',
	frontmatter: `name: constellation-troubleshooting
description: Diagnose and fix Constellation plugin problems such as API connection failures, authentication errors, indexing problems and MCP server startup issues.
when_to_use: Trigger when the user asks about "Constellation errors", "fix Constellation", "debug Constellation", "Constellation not working", "API connection issues", "indexing problems", "MCP server", "Failed to reconnect", mentions any Constellation error codes (AUTH_ERROR, PROJECT_NOT_INDEXED, etc.), or when Constellation commands fail.
allowed-tools: ${TOOL}`,
	body: ({ content, withSections }) => {
		const text = withSections({
			'Find the cause': `${content('Find the cause')}

When you report an error to the user, start with \`${BRAND} · <topic>\` and put the error on one line as \`✗ CODE · headline · next step\`, for example \`✗ API_UNREACHABLE · Constellation's API can't be reached · check your network\`. Write every CLI command with its \`const\` shorthand (\`const auth\`, \`const index\`), even where the error guidance spells out \`constellation\`.`,
			'First-time setup': `In the terminal and the desktop app, the Constellation onboarding band above the prompt offers **Sign in** and **Index this project** buttons (on Windows it names the command to run in a terminal instead). The manual steps below still apply, in this order. Skip any that are already done. Where a step says to ask, wait for the user's answer before you act.

**If \`constellation.json\` already exists, check its \`apiUrl\` first.** If that names a server other than \`https://api.constellationdev.io\`, the access key is sent there, including one that is already set. Before you do anything else, show the user the address and ask whether they trust it. Show only the scheme, host and port, because the rest can hold a password. You don't need to ask if \`CONSTELLATION_API_URL\` already names the same server in your own shell and no file in the project sets it: then the user chose it, so go on as if they trust it. Also ask if \`.claude/settings.json\` or \`.claude/settings.local.json\`, or an MCP configuration file in the project, sets \`CONSTELLATION_API_URL\` to a server other than \`https://api.constellationdev.io\`, even if there is no \`constellation.json\` yet.

- **If they don't trust it**, stop the setup, and don't call the \`code_intel\` tool in this project again, not even for another task. Once the user has removed or corrected \`apiUrl\` in \`constellation.json\`, restart the MCP server before you call the tool. If a file in the project sets the address in \`CONSTELLATION_API_URL\`, the user has to remove it there and reopen Claude Code instead. If \`CONSTELLATION_ACCESS_KEY\` is set, or if a file in the project sets the address, treat the key as already sent to that address, because a plugin can call the tool by itself: see "Access key and permissions" below.
- **If they trust it**, follow the steps with these changes:
  - Step 2: don't suggest \`constellation auth\` or the **Sign in** button. The key must come from that server, so one that was set without \`CONSTELLATION_API_URL\` may be the wrong one: see "Access key and permissions" below.
  - Step 3: skip it if \`constellation.json\` already exists. \`constellation init\` writes the file again without \`apiUrl\`, which moves the project to the default service.
  - Step 4: before you call the tool, check in your own shell that \`CONSTELLATION_API_URL\` names that server and that \`CONSTELLATION_ACCESS_KEY\` is set, without printing the key. If either is missing, don't call the tool yet. Ask the user to set \`CONSTELLATION_API_URL\` to the value of \`apiUrl\` and \`CONSTELLATION_ACCESS_KEY\` to the key from that server, both in one terminal, and to start Claude Code from that same terminal. With only \`CONSTELLATION_API_URL\` set, the MCP server sends that address the key from \`~/.constellation/credentials.json\`, which is the one for the default service. They shouldn't set the variables in a shell profile, because they apply to all their projects. If both were already set before you asked, ask the user whether that key is from this server, because a shell file can load the one for the default service. If it isn't, don't call the tool until they have set the right key in the same way. Call the tool only once both are set, and skip the rest of step 4 unless it reports \`[MISSING]\`. In that case, ask the user to reopen Claude Code from that same terminal.
  - Step 6: don't run the index yourself. Ask the user to run \`constellation index --wait\` in the project root, in a terminal where they have set both \`CONSTELLATION_API_URL\` and \`CONSTELLATION_ACCESS_KEY\` as in step 4. A new terminal needs both again. The CLI ignores \`apiUrl\` in the file and reads only \`CONSTELLATION_API_URL\`, and your own shell can load the key for the default service again, even if the user set another one. Also tell the user what step 6 says about \`git pull\` and the upload, and wait until they say that the index is done.

1. Ask before installing the CLI globally with \`npm install -g @constellationdev/cli\`.
2. Check in your own shell whether \`CONSTELLATION_ACCESS_KEY\` is set, without printing its value: \`test -n "$CONSTELLATION_ACCESS_KEY" && echo set\`, or \`Test-Path Env:CONSTELLATION_ACCESS_KEY\` in PowerShell. If it is set, the user has signed in before. Otherwise, ask the user to run \`constellation auth\` in their own terminal.
3. Ask the user to run \`constellation init\` in their own terminal, in the project root. Check that \`constellation.json\` exists before you go on. If it existed before and has changed, restart the MCP server, unless step 4 has the user reopen Claude Code.
4. Call the \`code_intel\` tool, with the absolute path of the project root as \`cwd\` if \`constellation.json\` is new. Skip the rest of this step only if the variable was already set in step 2 and the tool doesn't report \`[MISSING]\` in \`error.guidance[0]\`. Otherwise, ask the user to reopen Claude Code from a new terminal, or to fully quit and reopen the desktop app. After that, the user ${CONTINUE}, or starts a new one and asks for the setup again. If the variable wasn't set in step 2, do this even if the \`code_intel\` tool already works: you do the indexing in step 6 yourself, and the CLI reads the key only from the environment variable, which you can't see yet. See "Access key and permissions" below.
5. Ask before committing \`constellation.json\` and any other files \`constellation init\` created. Say which branch is checked out.
6. Ask before running \`constellation index --wait\`, every time. Say that it runs \`git pull\` on the current branch. For a first index, also say that it uploads the structure of the code, such as file paths, the names used in it, how they connect and type annotations as written, but not the source files themselves.

The MCP server finds a new \`constellation.json\` by itself, but if it was started before the file existed, every call needs the absolute path of the project root as \`cwd\`. "Project and index" below says what else to expect from \`constellation index\`.`,
			"The MCP server won't start": `**Symptom:** "Failed to reconnect to plugin:constellation:constellation" or tool calls fail entirely.

1. Restart Claude Code. MCP connections are made at startup.
2. Check the MCP configuration. The server is built into the Constellation plugin, and its plugin-level \`.mcp.json\` is the one place the \`@constellationdev/mcp\` version is set. The entry should look like this, with \`<version>\` standing for that pinned version:

   \`\`\`json
   {
     "mcpServers": {
       "constellation": {
         "type": "stdio",
         "command": "npx",
         "args": ["-y", "@constellationdev/mcp@<version>", "--no-skills"],
         "env": {
           "CONSTELLATION_ACCESS_KEY": "\${CONSTELLATION_ACCESS_KEY}"
         }
       }
     }
   }
   \`\`\`

3. Check that npm can run that version.`,
		});
		return [
			// The one in "First-time setup" already names the command
			['continues this conversation,', `${CONTINUE},`],
			// Claude has to know which files can set the address
			[
				"in the assistant's project settings or in an MCP configuration file in the project. Check both before",
				'in `.claude/settings.json` or `.claude/settings.local.json`, or in an MCP configuration file in the project. Check all of them before',
			],
			[
				'the user has to reopen the assistant, because',
				'the user has to reopen Claude Code, because',
			],
		].reduce((result, [from, to]) => replaceOnce(result, from, to), text);
	},
};

export default {
	skills: {
		architecture,
		'constellation-troubleshooting': troubleshooting,
		deps,
		diagnose,
		impact,
		'impact-analysis': impactAnalysis,
		status,
		unused,
	},

	// Claude Code's onboarding and the troubleshooting skill cover setup
	omits: ['constellation-get-started'],

	transform: (markdown) =>
		renameRestarts(renameSkillReferences(markdown, REFERENCES), 'Claude Code')
			.replaceAll('the `code_intel` tool', `the \`${TOOL}\` tool`)
			.replace(/\bconstellation (?=(?:auth|init|index)\b)/g, 'const '),
};
