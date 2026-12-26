import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getAccessKeyFilePath } from '../../../src/config/access-key.js';

const SCRIPT = path.resolve('scripts/export-skills.mjs');
const CLAUDE_TOOL = 'mcp__plugin_constellation_constellation__code_intel';

const HOST_SKILLS = {
	'agent-plugin': [
		'architecture-overview',
		'constellation-get-started',
		'constellation-status',
		'constellation-troubleshooting',
		'dead-code',
		'dependency-analysis',
		'impact-analysis',
	],
	claude: [
		'architecture',
		'constellation-troubleshooting',
		'deps',
		'diagnose',
		'impact',
		'impact-analysis',
		'status',
		'unused',
	],
	codex: [
		'architecture',
		'deps',
		'diagnose',
		'get-started',
		'impact',
		'status',
		'troubleshooting',
		'unused',
	],
};
const HOSTS = Object.entries(HOST_SKILLS);

/** What each host calls the tool, and what the user restarts there. */
const TOOLS: Record<string, string> = {
	'agent-plugin': 'code_intel',
	claude: CLAUDE_TOOL,
	codex: 'mcp__constellation__code_intel',
};
const APPS: Record<string, string> = {
	'agent-plugin': 'the MCP server',
	claude: 'Claude Code',
	codex: 'Codex',
};

const CUSTOM_SERVER =
	'`apiUrl` in `constellation.json` or `CONSTELLATION_API_URL` names a server other than `https://api.constellationdev.io`';
/** Leads from an index instruction to the rule for a custom address. */
const CUSTOM_INDEX = `If ${CUSTOM_SERVER}, don't run the index yourself: see "Access key and permissions"`;

/** What Claude's commands show the user for a branch without an index. */
const NOT_INDEXED = "⚠ This branch hasn't been indexed yet · const index";
const CUSTOM_NOT_INDEXED =
	'⚠ This branch hasn\'t been indexed yet · this project uses a custom address · ask Claude to follow "Access key and permissions" in the constellation-troubleshooting skill';

/** Where a project can set `CONSTELLATION_API_URL`, after "in" and as a subject. */
const PROJECT_SETTINGS: Record<string, { inside: string; subject: string }> = {
	shared: {
		inside:
			"in the assistant's project settings or in an MCP configuration file in the project. Check both",
		subject:
			"the assistant's project settings or an MCP configuration file in the project",
	},
	claude: {
		inside:
			'in `.claude/settings.json` or `.claude/settings.local.json`, or in an MCP configuration file in the project. Check all of them',
		subject:
			'`.claude/settings.json` or `.claude/settings.local.json`, or an MCP configuration file in the project,',
	},
};

/** The key file the server reads, as the skills write it. */
const KEY_FILE = `~/${path
	.relative(os.homedir(), getAccessKeyFilePath()!)
	.split(path.sep)
	.join('/')}`;

/** Each host's troubleshooting skill. */
const TROUBLESHOOTING = [
	['agent-plugin', 'constellation-troubleshooting'],
	['codex', 'troubleshooting'],
	['claude', 'constellation-troubleshooting'],
];

describe('export-skills', () => {
	let temp: string;
	let out: string;

	const runScript = (script: string, ...args: string[]) => {
		// Started elsewhere: the script must find the skills by its own location
		const { status, stdout, stderr } = spawnSync(
			process.execPath,
			[script, ...args],
			{ cwd: temp, encoding: 'utf8' },
		);
		return { status, stdout, stderr };
	};
	const run = (...args: string[]) => runScript(SCRIPT, ...args);
	const read = (file: string) => fs.readFileSync(path.join(out, file), 'utf8');
	const files = () =>
		fs
			.readdirSync(out, { recursive: true, encoding: 'utf8' })
			.filter((file) => fs.statSync(path.join(out, file)).isFile())
			.map((file) => file.split(path.sep).join('/'));

	beforeEach(() => {
		temp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-skills-'));
		out = path.join(temp, 'skills');
	});

	afterEach(() => {
		fs.rmSync(temp, { recursive: true, force: true });
	});

	describe.each(HOSTS)('%s', (host, skills) => {
		beforeEach(() => {
			expect(run('--host', host, '--out', out).stderr).toBe('');
		});

		it('should export its skills, marked as generated, with LF endings', () => {
			expect(fs.readdirSync(out).sort()).toEqual(skills);
			for (const skill of skills) {
				expect(read(`${skill}/SKILL.md`)).toMatch(
					/^---\n(?:.+\n)+---\n\n<!-- Generated .* Do not edit\. -->\n\n/,
				);
			}
			for (const file of files()) {
				expect(read(file)).not.toContain('\r');
				if (file.endsWith('.md')) {
					expect(read(file)).toMatch(/^<!-- Generated .* -->$/m);
				}
			}
		});

		it('should pass --check on its own output', () => {
			expect(run('--host', host, '--out', out, '--check').status).toBe(0);
		});
	});

	it('should fail --check, list every difference and write nothing', () => {
		run('--host', 'codex', '--out', out);
		fs.appendFileSync(path.join(out, 'deps/SKILL.md'), 'edited\n');
		fs.rmSync(path.join(out, 'unused/agents/openai.yaml'));
		fs.writeFileSync(path.join(out, 'extra.md'), 'extra\n');

		const { status, stderr } = run('--host', 'codex', '--out', out, '--check');
		expect(status).toBe(1);
		expect(stderr.trim().split('\n').slice(1)).toEqual([
			'  changed: deps/SKILL.md',
			'  extra: extra.md',
			'  missing: unused/agents/openai.yaml',
		]);
		expect(read('deps/SKILL.md')).toContain('edited');
		expect(files()).not.toContain('unused/agents/openai.yaml');
	});

	it('should fail --check when the folder does not exist', () => {
		const { status, stderr } = run('--host', 'claude', '--out', out, '--check');
		expect(status).toBe(1);
		expect(stderr).toContain('missing: impact/SKILL.md');
		expect(fs.existsSync(out)).toBe(false);
	});

	it('should report extra files after an export without deleting them', () => {
		fs.mkdirSync(out);
		fs.writeFileSync(path.join(out, 'old.md'), 'old\n');
		const { status, stderr } = run('--host', 'claude', '--out', out);
		expect(status).toBe(1);
		expect(stderr).toContain('extra: old.md');
		expect(files()).toContain('old.md');
	});

	it('should ignore .DS_Store', () => {
		run('--host', 'claude', '--out', out);
		fs.writeFileSync(path.join(out, '.DS_Store'), '');
		fs.writeFileSync(path.join(out, 'deps/.DS_Store'), '');
		expect(run('--host', 'claude', '--out', out, '--check').status).toBe(0);
		expect(run('--host', 'claude', '--out', out).status).toBe(0);
	});

	describe.each([
		['file', 'deps/SKILL.md'],
		['folder', 'deps'],
	])('with a symlinked %s in the output folder', (_, link) => {
		let outside: string;

		beforeEach(() => {
			run('--host', 'claude', '--out', out);
			// Same content as the export, so only the link itself is wrong
			outside = path.join(temp, 'outside');
			fs.renameSync(path.join(out, link), outside);
			fs.symlinkSync(outside, path.join(out, link));
		});

		it('should fail --check', () => {
			const { status, stderr } = run(
				...['--host', 'claude', '--out', out, '--check'],
			);
			expect(status).toBe(1);
			expect(stderr).toContain(`symlink: ${link}`);
		});

		it('should export nothing', () => {
			const target = link === 'deps' ? path.join(outside, 'SKILL.md') : outside;
			fs.writeFileSync(target, 'theirs\n');
			fs.rmSync(path.join(out, 'architecture'), { recursive: true });

			const { status, stderr } = run('--host', 'claude', '--out', out);
			expect(status).toBe(1);
			expect(stderr).toContain(`Nothing was exported`);
			expect(stderr).toContain(link);
			expect(fs.readFileSync(target, 'utf8')).toBe('theirs\n');
			expect(fs.existsSync(path.join(out, 'architecture'))).toBe(false);
		});
	});

	describe('after an edit to a shared skill', () => {
		/** Exports from a copy of the skills in which `edit` changed one. */
		const exportEdited = (
			host: string,
			skill: string,
			edit: (text: string) => string,
		) => {
			const repo = path.join(temp, 'repo');
			for (const folder of ['scripts', 'skills']) {
				fs.cpSync(path.resolve(folder), path.join(repo, folder), {
					recursive: true,
				});
			}
			const file = path.join(repo, 'skills', skill, 'SKILL.md');
			const text = fs.readFileSync(file, 'utf8');
			expect(edit(text)).not.toBe(text);
			fs.writeFileSync(file, edit(text));
			const script = path.join(repo, 'scripts/export-skills.mjs');
			return runScript(script, '--host', host, '--out', out);
		};
		const append = (addition: string) => (text: string) => text + addition;

		it('should not take a "## " line in a code block for a section', () => {
			const code = '```bash\n## a comment\necho done\n```';
			const { status, stderr } = exportEdited(
				'claude',
				'architecture-overview',
				(text) => text.replace('## Report\n', `## Report\n\n${code}\n`),
			);
			expect(stderr).toBe('');
			expect(status).toBe(0);
			expect(read('architecture/SKILL.md')).toContain(code);
			expect(read('architecture/SKILL.md')).toContain('6. **Observations**');
		});

		describe('with a code block added to a section Claude replaces', () => {
			// After the section's own block: before it, two misread blocks would
			// cancel out and nothing would be lost
			const exportWithBlock = (block: string) =>
				exportEdited('claude', 'constellation-troubleshooting', (text) =>
					text.replace("3. Check that the server's entry", `${block}\n\n$&`),
				);

			it.each(['3. ```bash', '- ```bash', '- 1) ~~~'])(
				'should keep the sections after a block that opens with %s',
				(opening) => {
					const fence = opening.includes('~') ? '~~~' : '```';
					const { status, stderr } = exportWithBlock(
						`${opening}\n   echo done\n   ${fence}`,
					);
					expect(stderr).toBe('');
					expect(status).toBe(0);
					const text = read('constellation-troubleshooting/SKILL.md');
					expect(text).toContain('## Access key and permissions');
					expect(text).toContain('## All error codes');
				},
			);

			it('should fail when the block is never closed', () => {
				const { status, stderr } = exportWithBlock('```bash\necho done');
				expect(status).toBe(1);
				expect(stderr).toContain('A code block is never closed');
				expect(fs.existsSync(out)).toBe(false);
			});

			it('should fail when a later block would close it', () => {
				const { status, stderr } = exportEdited(
					'claude',
					'constellation-troubleshooting',
					(text) =>
						text
							.replace("3. Check that the server's entry", '```\nopen\n\n$&')
							.replace(
								'## Access key and permissions\n',
								'$&\n```bash\necho done\n```\n',
							),
				);
				expect(status).toBe(1);
				expect(stderr).toContain(
					'A code block is never closed, after "The MCP server won\'t start"',
				);
				expect(fs.existsSync(out)).toBe(false);
			});

			it.each(['````', '~~~'])(
				'should accept "```bash" as text in a block that opens with %s',
				(fence) => {
					const { status, stderr } = exportWithBlock(
						`${fence}\n\`\`\`bash\necho done\n\`\`\`\n${fence}`,
					);
					expect(stderr).toBe('');
					expect(status).toBe(0);
					expect(read('constellation-troubleshooting/SKILL.md')).toContain(
						'## Access key and permissions',
					);
				},
			);
		});

		it.each([
			'The `dead-code` skill helps.',
			'Use the `dependency-analysis` and `dead-code` skills.',
			'Use the `constellation-status` check.',
		])('should fail on a skill name it cannot replace: %s', (text) => {
			for (const host of ['claude', 'codex']) {
				const { status, stderr } = exportEdited(
					host,
					'constellation-troubleshooting',
					append(`\n${text}\n`),
				);
				expect(status).toBe(1);
				expect(stderr).toContain('names the shared skill');
				expect(fs.existsSync(out)).toBe(false);
			}
		});

		it.each([
			'Restart the server.',
			'Restarting the MCP server helps.',
			'Restart the MCP servers.',
			'Then restart it.',
		])('should fail on a restart it cannot replace: %s', (text) => {
			for (const host of ['claude', 'codex']) {
				const { status, stderr } = exportEdited(
					host,
					'constellation-troubleshooting',
					append(`\n${text}\n`),
				);
				expect(status).toBe(1);
				expect(stderr).toContain('Write "restart the MCP server" instead of');
				expect(fs.existsSync(out)).toBe(false);
			}
		});

		it.each([
			['claude', 'dead-code'],
			['codex', 'constellation-status'],
		])('should fail for %s on a new section in %s', (host, skill) => {
			const { status, stderr } = exportEdited(
				host,
				skill,
				append('\n## Brand new\n\nText.\n'),
			);
			expect(status).toBe(1);
			expect(stderr).toContain('neither used nor omitted: Brand new');
			expect(fs.existsSync(out)).toBe(false);
		});

		it('should fail when a section left out on purpose is gone', () => {
			const { status, stderr } = exportEdited('claude', 'dead-code', (text) =>
				text.replace('## Confirm before deleting', '## Confirm first'),
			);
			expect(status).toBe(1);
			expect(stderr).toContain('neither used nor omitted: Confirm first');
		});
	});

	it.each([
		['agent-plugin', 'constellation-get-started'],
		['codex', 'get-started'],
	])('should ask before each setup step in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		// Each question has to be in the line of its own step
		expect(text).toMatch(/^\d\. .*\bask\b.*\binstalling\b/im);
		expect(text).toMatch(
			/^\d\. .*\bask\b.*\bcommitting `constellation\.json` and any other files `constellation init` created\b.*which branch is checked out/im,
		);
		expect(text).toMatch(
			/^\d\. .*\bask\b.*index --wait`.*`git pull` on the current branch.*type annotations.*not the source files/im,
		);
	});

	it('should ask before each setup step in claude', () => {
		run('--host', 'claude', '--out', out);
		const text = read('constellation-troubleshooting/SKILL.md');
		// In this order: the CLI sees the new key only after the reopening
		expect(text).toMatch(
			new RegExp(
				[
					/^1\. Ask before installing .*/,
					/2\. Check in your own shell whether `CONSTELLATION_ACCESS_KEY` is set, without printing its value: .* If it is set, the user has signed in before\. Otherwise, ask the user to run `const auth` in their own terminal\./,
					/3\. Ask the user to run `const init` .*/,
					/4\. Call the `\w+` tool, .* Skip the rest of this step only if .* Otherwise, ask the user to reopen Claude Code from a new terminal, or to fully quit and reopen the desktop app\. .* If the variable wasn't set in step 2, do this even if the `mcp__\w+` tool already works: you do the indexing in step 6 yourself, and the CLI reads the key only from the environment variable, which you can't see yet\. See "Access key and permissions" below\./,
					/5\. Ask before committing .*any other files `const init` created.*which branch is checked out\./,
					/6\. Ask before running `const index --wait`, every time\..*`git pull` on the current branch\..*first index, also say.*type annotations.*not the source files.*$/,
				]
					.map(({ source }) => source)
					.join('\n'),
				'm',
			),
		);
	});

	it.each([
		['agent-plugin', 'constellation-get-started'],
		['codex', 'get-started'],
	])('should reopen the assistant before indexing in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		const [, ...steps] = text.split(/^\d\. /m);
		expect(steps[1]).toMatch(/`constellation auth`/);
		expect(steps[2]).toMatch(/`constellation init`/);
		expect(steps[3]).toMatch(
			/^Call the `\w+` tool, .* Skip the rest of this step only if .* Otherwise, ask the user to reopen the assistant, .* If the variable wasn't set in step 2, do this even if the `\w+` tool already works: you do the indexing in step 6 yourself, and the CLI reads the key only from the environment variable, which you can't see yet\. .*open a new terminal and start the assistant from there, or fully quit and reopen a desktop app\b.*Skip the finished steps and carry on with step 5\b.*Linux.* login shell doesn't read `~\/\.profile`, .*`source ~\/\.profile` first, or logs out and in again\.$/m,
		);
		expect(steps[4]).toMatch(/^Ask before committing /);
		expect(steps[5]).toMatch(/^Ask before running `constellation index /);
		expect(steps.at(-1)).toMatch(/^Check the setup /);
		expect(steps).toHaveLength(host === 'codex' ? 8 : 7);
		expect(text).toMatch(/^A program only sees .* Repeat step 4\b/m);
	});

	it.each([
		['agent-plugin', 'constellation-troubleshooting', 'error'],
		['codex', 'troubleshooting', 'errorDetails'],
		['claude', 'constellation-troubleshooting', 'error'],
	])('should say how to pick up a new key in %s %s', (host, skill, error) => {
		run('--host', host, '--out', out);
		const [, section] = /^## Access key and permissions\n\n(.*?)^## /ms.exec(
			read(`${skill}/SKILL.md`),
		)!;
		// Released CLI versions may not write the file, so this can't be the only fix
		expect(section).toMatch(
			/^2\. Call the `\w+` tool again\. Newer CLI versions also save the key to `~\/\.constellation\/credentials\.json`, .* If the error comes back, ask the user to reopen the assistant\b/m,
		);
		expect(section).toMatch(
			/environment from the app that starts it, .*open a new terminal and start the assistant from there, or fully quit and reopen the desktop app\b/,
		);
		expect(section).toMatch(
			/^- On Linux, .* login shell doesn't read `~\/\.profile`.*`source ~\/\.profile` first, or logs out and in again\.$/m,
		);
		expect(section).toContain(
			'the last four characters of that key: note them before you start.',
		);
		expect(section).toContain(
			`**If the error comes back after reopening**, read \`${error}.guidance[0]\` again:\n`,
		);
		// Restarting only the server passes on the old key. The one restart in
		// this section is for a corrected address
		expect(
			section.replace(/^\*\*If they don't trust it\*\*, .*$/m, ''),
		).not.toMatch(/restart/i);
	});

	it.each([
		['agent-plugin', 'constellation-troubleshooting', 'error'],
		['codex', 'troubleshooting', 'errorDetails'],
		['claude', 'constellation-troubleshooting', 'error'],
	])(
		'should tell a missing key from a rejected one in %s %s',
		(host, skill, error) => {
			run('--host', host, '--out', out);
			expect(read(`${skill}/SKILL.md`)).toMatch(
				new RegExp(
					`^\\*\\*\`AUTH_ERROR\`:\\*\\* .*\`${error}\\.guidance\\[0\\]\` says which:\n\n` +
						'- `\\[MISSING\\]`: .*found no usable key\\..* refused the file .*says why\\.\n' +
						'- `\\[INVALID\\]`: the `CONSTELLATION_ACCESS_KEY` environment variable .*\n' +
						'- `\\[OK\\]`: .*rejected\\. .*from the variable or from the file, ',
					'm',
				),
			);
		},
	);

	it.each([
		['agent-plugin', 'constellation-troubleshooting', 'error'],
		['codex', 'troubleshooting', 'errorDetails'],
		['claude', 'constellation-troubleshooting', 'error'],
	])(
		'should say when reopening is always needed in %s %s',
		(host, skill, error) => {
			run('--host', host, '--out', out);
			const [, cases] =
				/^\*\*When reopening is always needed\.\*\* .*\n\n((?:- .*\n)+)/m.exec(
					read(`${skill}/SKILL.md`),
				)!;
			expect(cases.trim().split('\n')).toEqual([
				expect.stringContaining(
					`\`${error}.guidance[0]\` contains \`[INVALID]\`, or \`[OK]\` with \`CONSTELLATION_ACCESS_KEY\`. The variable takes priority over the file, `,
				),
				expect.stringMatching(
					/custom API address in `apiUrl`\. The file isn't used there, only the variable\.$/,
				),
				expect.stringMatching(
					/ index the project, and `CONSTELLATION_ACCESS_KEY` isn't set in your own shell\. The CLI reads the key only from the variable\b/,
				),
			]);
		},
	);

	it.each([
		['agent-plugin', 'constellation-get-started', ''],
		['agent-plugin', 'constellation-troubleshooting', ''],
		['codex', 'get-started', 'codex resume'],
		['codex', 'troubleshooting', 'codex resume'],
		['claude', 'constellation-troubleshooting', 'claude --continue'],
	])(
		'should say how to come back after reopening in %s %s',
		(host, skill, command) => {
			run('--host', host, '--out', out);
			const how = command
				? ` (in a terminal: \`${command}\` in the same folder)`
				: '';
			const reopenings = read(`${skill}/SKILL.md`)
				.split('\n')
				.filter((line) => /\bfully quit and reopen\b/.test(line));
			// Claude's setup steps are in its troubleshooting skill
			expect(reopenings).toHaveLength(host === 'claude' ? 2 : 1);
			for (const line of reopenings) {
				expect(line).toContain(
					`. After that, the user continues this conversation${how}, or starts a new one and asks for the setup again.`,
				);
			}
		},
	);

	describe.each(TROUBLESHOOTING)(
		'access key section in %s %s',
		(host, skill) => {
			let text: string;
			let section: string;

			beforeEach(() => {
				run('--host', host, '--out', out);
				text = read(`${skill}/SKILL.md`);
				[, section] = /^## Access key and permissions\n\n(.*?)^## /ms.exec(
					text,
				)!;
			});

			it('should ask about a custom address before it advises a key', () => {
				const [, custom, rest] =
					/^(If the line also says `Custom address`, .*?)^For the default address:\n(.*)/ms.exec(
						section,
					)!;
				expect(custom).toMatch(
					/ a server other than the default Constellation API\. .* show the user that address and ask whether they trust it\. Show only the scheme, host and port\b/m,
				);
				expect(custom).toMatch(
					/^\*\*If they don't trust it\*\*, stop there, don't suggest a key, /m,
				);
				expect(custom).toMatch(/^- Don't suggest `\w+ auth`: /m);
				expect(custom).not.toMatch(/\brun `\w+ auth`/);
				expect(rest).toMatch(/^1\. Ask the user to run `\w+ auth`/m);
			});

			it('should ask about a custom address that no error line names', () => {
				// After a successful call, a 403 or a 404, the agent has to look itself
				expect(section).toMatch(
					/^If the line also says `Custom address`, or if there is no such line but `apiUrl` names a server other than `https:\/\/api\.constellationdev\.io` and `CONSTELLATION_API_URL` doesn't name the same server in your own shell, .* ask whether they trust it\. /m,
				);
			});

			it('should ask again when the address is not the one the user answered for', () => {
				expect(section).toMatch(
					/^If the line also says `Custom address`, .* You don't need to ask again if the user has already answered for this same address\.$/m,
				);
			});

			it('should ask about an address that a file in the project sets', () => {
				const [project] =
					/^\*\*A project can also set `CONSTELLATION_API_URL`\*\*, .*$/m.exec(
						section,
					)!;
				const { inside } = PROJECT_SETTINGS[host] ?? PROJECT_SETTINGS.shared;
				expect(project).toContain(
					`, ${inside} before you treat that variable as the user's choice. If one of them names a server other than \`https://api.constellationdev.io\`, show the user that address and ask in the same way, even if your own shell has the same value.`,
				);
				// With the address in the environment, the server also sends the key
				// from the file, and it keeps the address until the app is reopened
				expect(project).toContain(
					` If they don't trust it, the advice below covers that setting as well as \`apiUrl\`, with two differences: the MCP server may also have sent that address the key from \`${KEY_FILE}\`, and once the setting is removed, the user has to reopen ${host === 'claude' ? 'Claude Code' : 'the assistant'}, because starting only the server again passes on the old address.`,
				);
				expect(section.indexOf(project)).toBeLessThan(
					section.indexOf("**If they don't trust it**"),
				);
			});

			it('should ban every later call to an address the user does not trust', () => {
				const [untrusted] = /^\*\*If they don't trust it\*\*, .*$/m.exec(
					section,
				)!;
				expect(untrusted).toContain(
					` don't call the \`${TOOLS[host]}\` tool in this project again, not even for another task. Once the user has removed or corrected \`apiUrl\` in \`constellation.json\`, restart ${APPS[host]} before you call the tool.`,
				);
			});

			it('should say that the key was already sent to an address the user does not trust', () => {
				const [, untrusted] =
					/^\*\*If they don't trust it\*\*, (.*?)^\*\*If they trust it\*\*/ms.exec(
						section,
					)!;
				// With [MISSING], nothing was sent. After the setup steps, there is
				// no such line
				expect(untrusted).toMatch(
					/ If the line says `\[OK\]` or `\[INVALID\]`, if a call has already succeeded or failed with `AUTHZ_ERROR` or `PROJECT_NOT_INDEXED`, or if the setup steps sent you here and `CONSTELLATION_ACCESS_KEY` is set, also tell them:$/m,
				);
				expect(untrusted).toMatch(
					/^- .*`CONSTELLATION_ACCESS_KEY` has already been sent to that address\. If you came from the setup steps, assume so, because a plugin can call the tool by itself\. .* revoke it in the Constellation web app and create a new one\.$/m,
				);
				expect(untrusted).toMatch(
					/^- They shouldn't use Constellation in this project until `apiUrl` in `constellation\.json` is removed or corrected\b.*the new key goes there as well\.$/m,
				);
			});

			it('should give the same advice for a server set in CONSTELLATION_API_URL', () => {
				const [trusted] = /^\*\*If they trust it\*\*, .*$/m.exec(section)!;
				expect(trusted).toMatch(
					/ also applies if `CONSTELLATION_API_URL` is set to another server in your own shell or in the server's entry in the MCP configuration\. If no file in the project sets it, you don't need to ask about that address, because the user chose it\./,
				);
				// The two settings can name different servers
				expect(trusted).toMatch(
					/ If `apiUrl` names a third server, the rule above still decides whether you ask about that one\.$/,
				);
				expect(section.indexOf(trusted)).toBeLessThan(
					section.search(/^- Don't suggest `\w+ auth`: /m),
				);
			});

			it('should lead from AUTHZ_ERROR to the advice on custom addresses first', () => {
				const [denied] = /^\*\*`AUTHZ_ERROR`:\*\* .*$/m.exec(section)!;
				expect(denied).toContain(
					` If ${CUSTOM_SERVER}, start with the advice on custom addresses above. If the user trusts that server and the key comes from it, ask them to check the project and the key's access there. For the default address, check in the Constellation web app `,
				);
			});

			it('should have the key for a custom address set in one terminal only', () => {
				const [key] = /^- The key must come from that server\..*$/m.exec(
					section,
				)!;
				expect(key).toMatch(
					/ set `CONSTELLATION_ACCESS_KEY` to it only in the terminal they start the assistant from for this project, then to reopen the assistant from that same terminal\./,
				);
				expect(key).toMatch(/ shouldn't set it in a shell profile: /);
			});

			it('should have the user run every index for a custom address', () => {
				const [custom] =
					/^\*\*If they trust it\*\*, .*?^For the default address:$/ms.exec(
						section,
					)!;
				const [index] = /^- Every time this project needs an index, .*$/m.exec(
					custom,
				)!;
				expect(index).toMatch(
					/ also where another section tells you to run it, ask the user to run `\w+ index --wait` in the project root, in a terminal where they have set both `CONSTELLATION_API_URL` to that server and `CONSTELLATION_ACCESS_KEY` to its key\./,
				);
				expect(index).toMatch(
					/ Don't run it yourself: the CLI ignores `apiUrl` in `constellation\.json`, and your own shell can load the key for the default service again\b/,
				);
				expect(index).toMatch(
					/ tell the user what "Project and index" says about `git pull` and the upload\.$/,
				);
			});

			it('should lead to the rule for a custom address before an index', () => {
				const [, index] =
					/^\*\*Before you run `\w+ index`:\*\* (.*?)^\*\*`PROJECT_NOT_INDEXED`/ms.exec(
						text,
					)!;
				expect(index).toContain(`\n- ${CUSTOM_INDEX}.\n`);
			});

			it('should say to replace a rejected key, which is not the default', () => {
				expect(section).toMatch(
					/^1\. Ask the user to run `\w+ auth` .*rejected, .*choose to replace the existing key, because the default answer is No\./m,
				);
			});

			it('should say where else a key can be set when the old one comes back', () => {
				expect(section).toMatch(
					/^- The old last four characters, or `\[INVALID\]`: .*old environment, so reopen it once more\b.* the key is set somewhere else\. .*only updates the variable in the user's own environment\. It can't change .*`env` entry in the MCP configuration, .*app's settings .*`~\/\.zshrc`\. Ask the user to remove or update it there\b/m,
				);
			});

			it('should lead from a missing key after reopening to the MCP configuration', () => {
				expect(section).toMatch(
					/^- `\[MISSING\]`: .*MCP configuration may not pass the variable on\. See "The MCP server won't start"\.$/m,
				);
				const [, start] = /^## The MCP server won't start\n\n(.*?)^## /ms.exec(
					text,
				)!;
				expect(start).toMatch(
					host === 'claude'
						? /"CONSTELLATION_ACCESS_KEY": "\$\{CONSTELLATION_ACCESS_KEY\}"/
						: /^3\. .*If the access key is in the `CONSTELLATION_ACCESS_KEY` environment variable, the entry also has to pass that variable on\./m,
				);
			});

			it('should say how the MCP configuration passes a custom address on', () => {
				const [, start] = /^## The MCP server won't start\n\n(.*?)^## /ms.exec(
					text,
				)!;
				if (host === 'claude') {
					// Claude Code passes its whole environment on, so `env` needs no address
					expect(start).toContain(
						'"args": ["-y", "@constellationdev/mcp@<version>", "--no-skills"],',
					);
				} else {
					expect(start).toMatch(
						/^3\. .* If the user has set `CONSTELLATION_API_URL`, the entry has to pass that on too\. Otherwise the key for their own server goes to the default service, or to the address in `apiUrl`\. Leave it out if it isn't set, because some apps pass on the unexpanded placeholder as the address\./m,
					);
					// With an address from the environment, the server also sends the
					// key from the file there
					expect(start).toContain(
						` If \`CONSTELLATION_ACCESS_KEY\` isn't set, don't pass the address on yet: the MCP server would send it the key from \`${KEY_FILE}\`, which is the one for the default service.\n`,
					);
				}
			});

			it('should name the key file the server reads for [MISSING]', () => {
				expect(section).toMatch(/^- `\[MISSING\]`: .* refused the file `/m);
				expect(section).toContain(`refused the file \`${KEY_FILE}\``);
			});
		},
	);

	it.each([
		['agent-plugin', 'constellation-get-started'],
		['codex', 'get-started'],
		['claude', 'constellation-troubleshooting'],
	])(
		'should look for the key before the sign-in without printing it in %s %s',
		(host, skill) => {
			run('--host', host, '--out', out);
			const [, step] = /^2\. (Check in your own shell .*)$/m.exec(
				read(`${skill}/SKILL.md`),
			)!;
			expect(step).toContain(
				'`test -n "$CONSTELLATION_ACCESS_KEY" && echo set`, or `Test-Path Env:CONSTELLATION_ACCESS_KEY` in PowerShell',
			);
			const [, isSet] =
				/ If it is set, (.*?)\. Otherwise, ask the user to run `\w+ auth`/.exec(
					step,
				)!;
			expect(isSet).toBe(
				host === 'claude'
					? 'the user has signed in before'
					: 'the user has signed in before, so skip the rest of this step',
			);
			// Any other command here could print the key
			expect(step.match(/`[^`]*\$[^`]*`/g)).toHaveLength(1);
		},
	);

	describe.each([
		['agent-plugin', 'constellation-get-started', 'error'],
		['codex', 'get-started', 'errorDetails'],
		['claude', 'constellation-troubleshooting', 'error'],
	])('setup steps in %s %s', (host, skill, error) => {
		let intro: string;
		let steps: string[];

		beforeEach(() => {
			run('--host', host, '--out', out);
			const text = read(`${skill}/SKILL.md`);
			const setup =
				host === 'claude'
					? /^## First-time setup\n(.*?)^## /ms.exec(text)![1]
					: text;
			[intro, ...steps] = setup.split(/^\d\. /m);
		});
		/** What changes in a step for a custom address the user trusts. */
		const change = (step: number) =>
			new RegExp(`^  - Step ${step}: (.*)$`, 'm').exec(intro)![1];

		it('should ask about a custom address before the first step', () => {
			expect(intro).toMatch(
				/^\*\*If `constellation\.json` already exists, check its `apiUrl` first\.\*\* .* a server other than `https:\/\/api\.constellationdev\.io`, .* Before you do anything else, show the user the address and ask whether they trust it\. Show only the scheme, host and port\b/m,
			);
			expect(intro).not.toMatch(/\bask the user to run `\w+ (?:auth|init)`/i);
			expect(steps[1]).toMatch(/\bask the user to run `\w+ auth`/);
		});

		it('should not ask again once the user has set CONSTELLATION_API_URL', () => {
			expect(intro).toContain(
				" You don't need to ask if `CONSTELLATION_API_URL` already names the same server in your own shell and no file in the project sets it: then the user chose it, so go on as if they trust it.",
			);
		});

		it('should ask about an address that a file in the project sets', () => {
			const { subject } = PROJECT_SETTINGS[host] ?? PROJECT_SETTINGS.shared;
			expect(intro).toContain(
				` Also ask if ${subject} sets \`CONSTELLATION_API_URL\` to a server other than \`https://api.constellationdev.io\`, even if there is no \`constellation.json\` yet.\n`,
			);
		});

		it('should have an address the user does not trust removed from the project file', () => {
			const [untrusted] = /^- \*\*If they don't trust it\*\*, .*$/m.exec(
				intro,
			)!;
			expect(untrusted).toContain(
				` before you call the tool. If a file in the project sets the address in \`CONSTELLATION_API_URL\`, the user has to remove it there and reopen ${host === 'claude' ? 'Claude Code' : 'the assistant'} instead.`,
			);
		});

		it('should ask about the address even if a key is already set', () => {
			expect(intro).toMatch(
				/ the access key is sent there, including one that is already set\./,
			);
		});

		it('should ban every later call to an address the user does not trust', () => {
			expect(intro).toContain(
				`- **If they don't trust it**, stop the setup, and don't call the \`${TOOLS[host]}\` tool in this project again, not even for another task. Once the user has removed or corrected \`apiUrl\` in \`constellation.json\`, restart ${APPS[host]} before you call the tool.`,
			);
		});

		it('should treat a key that is set as sent to an address the user does not trust', () => {
			const [untrusted] = /^- \*\*If they don't trust it\*\*, .*$/m.exec(
				intro,
			)!;
			expect(untrusted).toMatch(
				/\. If `CONSTELLATION_ACCESS_KEY` is set, or if a file in the project sets the address, treat the key as already sent to that address, because a plugin can call the tool by itself: see "Access key and permissions" /,
			);
			// The agent can't know what a plugin has called
			expect(untrusted).not.toMatch(/\bbeen called\b/);
		});

		it('should not sign in or run init for a custom address', () => {
			expect(change(2)).toMatch(
				/^don't suggest `\w+ auth`.* The key must come from that server\b.*see "Access key and permissions" /,
			);
			expect(change(3)).toMatch(
				/^skip it if `constellation\.json` already exists\. `\w+ init` writes the file again without `apiUrl`, /,
			);
		});

		it('should set the address and the key in one terminal, not in a profile', () => {
			expect(change(4)).toMatch(
				/ set `CONSTELLATION_API_URL` to the value of `apiUrl` and `CONSTELLATION_ACCESS_KEY` to the key from that server, both in one terminal, and to start .* from that same terminal\. .* They shouldn't set the variables in a shell profile\b/,
			);
		});

		it('should check both variables before it calls the tool for a custom address', () => {
			expect(change(4)).toMatch(
				/^before you call the tool, check in your own shell that `CONSTELLATION_API_URL` names that server and that `CONSTELLATION_ACCESS_KEY` is set, without printing the key\. If either is missing, don't call the tool yet\. Ask the user to set .* Call the tool only once both are set, and skip the rest of step 4 unless it reports `\[MISSING\]`\. In that case, ask the user to reopen .* from that same terminal\.$/,
			);
		});

		it('should ask which server the key is from when both variables were already set', () => {
			expect(change(4)).toContain(
				" If both were already set before you asked, ask the user whether that key is from this server, because a shell file can load the one for the default service. If it isn't, don't call the tool until they have set the right key in the same way. Call the tool only once both are set,",
			);
		});

		it('should say which key is sent when only the address is set', () => {
			expect(change(4)).toContain(
				` With only \`CONSTELLATION_API_URL\` set, the MCP server sends that address the key from \`${KEY_FILE}\`, which is the one for the default service.`,
			);
		});

		it('should have the user run the index for a custom address', () => {
			expect(change(6)).toMatch(
				/^don't run the index yourself\. Ask the user to run `\w+ index --wait` in the project root, in a terminal where they have set both `CONSTELLATION_API_URL` and `CONSTELLATION_ACCESS_KEY`/,
			);
			expect(change(6)).not.toMatch(
				/\bin your own shell\b|\bbefore you index\b/,
			);
			expect(steps[5]).toMatch(/^Ask before running `\w+ index --wait`/);
		});

		it('should say why the user runs the index for a custom address', () => {
			expect(change(6)).toMatch(
				/ The CLI ignores `apiUrl` in the file and reads only `CONSTELLATION_API_URL`, and your own shell can load the key for the default service again\b/,
			);
		});

		it('should still say what the index does for a custom address', () => {
			expect(change(6)).toMatch(
				/ tell the user what step 6 says about `git pull` and the upload\b/,
			);
			expect(steps[5]).toMatch(/ runs `git pull` .* uploads the structure /);
		});

		it('should call the tool before it decides about the reopening', () => {
			// "Otherwise" has to follow the condition for skipping the step
			expect(steps[3]).toContain(
				`Call the \`${TOOLS[host]}\` tool, with the absolute path of the project root as \`cwd\` if \`constellation.json\` is new. Skip the rest of this step only if the variable was already set in step 2 and the tool doesn't report \`[MISSING]\` in \`${error}.guidance[0]\`. Otherwise, ask the user to reopen `,
			);
		});
	});

	it.each([
		['agent-plugin', 'constellation-get-started', 'the MCP server'],
		['codex', 'get-started', 'Codex'],
		['claude', 'constellation-troubleshooting', 'Claude Code'],
	])(
		'should say how the server finds the new configuration in %s %s',
		(host, skill, app) => {
			run('--host', host, '--out', out);
			const text = read(`${skill}/SKILL.md`);
			expect(text).toMatch(
				new RegExp(
					`^3\\. .* If it existed before and has changed, restart ${app}, unless step 4 `,
					'm',
				),
			);
			expect(text).toMatch(
				/The MCP server finds a new `constellation\.json` by itself, but if it was started before the file existed, every call needs the absolute path of the project root as `cwd`\./,
			);
		},
	);

	it.each([
		['agent-plugin', 'constellation-get-started'],
		['codex', 'get-started'],
	])('should say where the key is stored in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		expect(text).toMatch(/^2\. .*`CONSTELLATION_ACCESS_KEY` environment/m);
		expect(text).toContain(`also save it to \`${KEY_FILE}\``);
		const [, missing] = /^## If the key is still missing\n\n(.*?)^## /ms.exec(
			text,
		)!;
		expect(missing).toMatch(
			/^The CLI reads the key only from the environment variable\b/,
		);
	});

	it.each([
		[
			'agent-plugin',
			'architecture-overview',
			'the `constellation-troubleshooting` skill',
		],
		['codex', 'architecture', '`$constellation:troubleshooting`'],
	])(
		'should lead to the rule for a custom address before it suggests an index in %s %s',
		(host, skill, troubleshooting) => {
			run('--host', host, '--out', out);
			expect(read(`${skill}/SKILL.md`)).toContain(
				`${CUSTOM_INDEX} in ${troubleshooting}. Otherwise, suggest running \`constellation index\`.`,
			);
		},
	);

	it.each(['architecture', 'unused'])(
		'should not suggest the plain index command for a custom address in claude %s',
		(skill) => {
			run('--host', 'claude', '--out', out);
			expect(read(`${skill}/SKILL.md`)).toContain(
				`first read \`apiUrl\` in \`constellation.json\`, then report \`${CUSTOM_NOT_INDEXED}\` under the brand line if ${CUSTOM_SERVER}, and \`${NOT_INDEXED}\` if not.`,
			);
		},
	);

	it('should not suggest the plain index command for a custom address in claude diagnose', () => {
		run('--host', 'claude', '--out', out);
		const [, custom, plain] =
			/^### If `result\.isIndexed` is false and .*?\n\n(.*?)^Otherwise:\n(.*?)^### /ms.exec(
				read('diagnose/SKILL.md'),
			)!;
		expect(custom).toContain(
			`First read \`apiUrl\` in \`constellation.json\`. If ${CUSTOM_SERVER}:\n`,
		);
		expect(custom).toContain(`\n${CUSTOM_NOT_INDEXED}\n`);
		expect(custom).not.toContain('const index');
		expect(plain).toContain(`\n${NOT_INDEXED}\n`);
	});

	it('should report each access key error with its own block in claude diagnose', () => {
		run('--host', 'claude', '--out', out);
		const blocks = [
			...read('diagnose/SKILL.md').matchAll(
				/^\*\*([^\n]*`AUTH_ERROR`[^\n]*):\*\*\n\n```\n(.*?)^```$/gms,
			),
		].map(([, label, block]) => [
			label,
			/^API +(.*)$/m.exec(block)![1],
			/^Auth +(.*)$/m.exec(block)![1],
			/^✗ AUTH_ERROR · (.*?) · /m.exec(block)![1],
		]);
		expect(blocks).toEqual([
			[
				'`AUTH_ERROR` with `Custom address` in `error.guidance[0]`',
				'· not checked',
				'⚠ custom address',
				expect.stringContaining('sends requests to'),
			],
			[
				'`AUTH_ERROR` with `[MISSING]` in `error.guidance[0]`',
				'· not checked',
				'✗ missing',
				'No usable access key was found',
			],
			[
				'Any other `AUTH_ERROR`',
				'✓ ok',
				'✗ error',
				"Your access key wasn't accepted",
			],
		]);
	});

	it('should report each access key error with its own line in claude status', () => {
		run('--host', 'claude', '--out', out);
		const rows = [
			...read('status/SKILL.md').matchAll(
				/^\| (.*`AUTH_ERROR`.*?) \| `✗ AUTH_ERROR · (.*?) · /gm,
			),
		].map(([, label, headline]) => [label, headline]);
		expect(rows).toEqual([
			[
				'`AUTH_ERROR` with `Custom address` in `error.guidance[0]`',
				expect.stringContaining('sends requests to'),
			],
			[
				'`AUTH_ERROR` with `[MISSING]` in `error.guidance[0]`',
				'No usable access key was found',
			],
			['Any other `AUTH_ERROR`', "Your access key wasn't accepted"],
		]);
	});

	// The cases overlap, so their order only counts with this rule
	it.each([
		['agent-plugin', 'constellation-status', 'Use the first row that fits.'],
		['codex', 'status', 'Use the first row that fits.'],
		['codex', 'diagnose', 'Use the first row that fits.'],
		['claude', 'status', 'using the first row that fits:'],
		['claude', 'diagnose', 'use the first one that fits:'],
		['claude', 'impact', 'using the first one that fits:'],
	])('should use the first case that fits in %s %s', (host, skill, rule) => {
		run('--host', host, '--out', out);
		expect(read(`${skill}/SKILL.md`)).toContain(rule);
	});

	it('should have the key for a custom address set in one terminal in every claude report', () => {
		run('--host', 'claude', '--out', out);
		let found = 0;
		for (const skill of HOST_SKILLS.claude) {
			for (const [line] of read(`${skill}/SKILL.md`).matchAll(
				/^.*✗ .* sends requests to .*$/gm,
			)) {
				found += 1;
				expect(line).toMatch(
					/ in one terminal, then reopen Claude Code from that same terminal\b/,
				);
			}
		}
		// Status, diagnose and four other commands
		expect(found).toBeGreaterThanOrEqual(6);
	});

	it('should say how to pick up a new key in every claude report', () => {
		run('--host', 'claude', '--out', out);
		let found = 0;
		for (const skill of HOST_SKILLS.claude) {
			for (const [, rest] of read(`${skill}/SKILL.md`).matchAll(
				/^.*✗ .* · const auth(.*)$/gm,
			)) {
				found += 1;
				expect(rest).toMatch(
					/^, then try again\. If the error comes back, reopen Claude Code from a new terminal\b/,
				);
			}
		}
		// Two in status, diagnose and four other commands, and two examples
		expect(found).toBeGreaterThanOrEqual(13);
	});

	it.each([
		['agent-plugin', 'constellation-troubleshooting'],
		['codex', 'troubleshooting'],
		['claude', 'constellation-troubleshooting'],
	])('should ask before a first index in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		expect(text).toMatch(
			/^2\. If the project has never been indexed, ask the user, then run `\w+ index --wait` in the project root\./m,
		);
		expect(text).toMatch(
			/ has no index yet\. Ask the user, then run `\w+ index --wait` on that branch\.$/m,
		);
	});

	it.each([
		['agent-plugin', 'constellation-troubleshooting'],
		['codex', 'troubleshooting'],
		['claude', 'constellation-troubleshooting'],
	])('should say what indexing does in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const [, section] = /^## Project and index\n\n(.*?)^## /ms.exec(
			read(`${skill}/SKILL.md`),
		)!;
		expect(section).toMatch(
			/^\*\*Before you run `\w+ index`:\*\* ask the user every time, .*`git pull` on the current branch\..*first index.*not the source files/,
		);
		expect(section).toMatch(
			/^- It indexes committed code only\. It stops if there are uncommitted changes/m,
		);
		expect(section).toMatch(
			/^- Always use `--wait`\. Without it, the command can return while the server is still working\.$/m,
		);
		expect(section).toMatch(
			/^- After a repeat run, compare `asOfCommit` .*with the current commit.* status check also passes with the old one\. If the command says "No changes detected", the index is current\b/m,
		);
		expect(section).toMatch(
			/^- If it stops at "Would you like to update now\?", run it again\.$/m,
		);
		expect(section).toMatch(/\brebuild with `\w+ index --full --wait`/);
	});

	it.each([
		['agent-plugin', 'constellation-get-started'],
		['codex', 'get-started'],
	])('should say what indexing does in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const [, step] = /^(6\. .*?)^7\. /ms.exec(read(`${skill}/SKILL.md`))!;
		expect(step).toMatch(
			/^ {3}- It indexes committed code only\. It stops if there are uncommitted changes/m,
		);
		expect(step).toMatch(/"Would you like to update now\?", run it again\.$/m);
		expect(step).toMatch(
			/^ {3}- Ask again before every later run, and always use `--wait`\./m,
		);
	});

	it.each([
		[
			'agent-plugin',
			'constellation-get-started',
			'the `constellation-status` skill',
		],
		[
			'agent-plugin',
			'constellation-troubleshooting',
			'the `constellation-status` skill',
		],
		['codex', 'get-started', '`$constellation:diagnose`'],
		['codex', 'troubleshooting', '`$constellation:diagnose`'],
		['claude', 'constellation-troubleshooting', '`/constellation:diagnose`'],
	])('should say how to run the index in %s %s', (host, skill, status) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		expect(text).toMatch(
			/^ *- It can take several minutes, so run it in the background or with a long time limit\. Stopping it cancels the index\b/m,
		);
		expect(text).toContain(
			`- If it says that this commit is already being indexed, or that the index is still processing, don't run it again: check later with ${status}.\n`,
		);
		expect(text).toMatch(
			/^ *- It indexes committed code only\..* It also stops if `git pull` fails, .*no upstream\. Ask the user before you push the branch or set an upstream\.$/m,
		);
	});

	it.each([
		['agent-plugin', 'constellation-troubleshooting', 'the MCP server'],
		['codex', 'troubleshooting', 'Codex'],
		['claude', 'constellation-troubleshooting', 'Claude Code'],
	])(
		'should restart after a configuration change in %s %s',
		(host, skill, app) => {
			run('--host', host, '--out', out);
			const text = read(`${skill}/SKILL.md`);
			expect(text).toContain(
				`## Project configuration\n\nThe server reads \`constellation.json\` once. After any change to it, restart ${app}.\n`,
			);
			const pointer = `If you change it, restart ${app}: see "Project configuration".`;
			for (const step of [
				/^1\. Check that `projectId` in .*$/m,
				/^3\. If the project sets `apiUrl` in .*$/m,
			]) {
				expect(step.exec(text)![0].endsWith(pointer)).toBe(true);
			}
		},
	);

	it.each([
		['agent-plugin', 'impact-analysis'],
		['codex', 'impact'],
		['claude', 'impact-analysis'],
	])('should find imports of a moved index file in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		expect(read(`${skill}/SKILL.md`)).toMatch(
			/^When you move a whole file, .* For an `index` file, search for the folder's name too\.$/m,
		);
	});

	it.each([
		['agent-plugin', 'dead-code'],
		['agent-plugin', 'impact-analysis'],
		['codex', 'unused'],
		['codex', 'impact'],
		['claude', 'impact-analysis'],
	])('should search everything before deleting in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		// A paragraph of its own, so that it covers every kind of symbol
		expect(read(`${skill}/SKILL.md`)).toMatch(
			/\n\nBefore deleting, search the whole codebase for the symbol's name, including its own file\. The list can miss files, .*\n\n/,
		);
	});

	it.each([
		['agent-plugin', 'impact-analysis'],
		['codex', 'impact'],
		['claude', 'impact-analysis'],
	])('should look for every place to update in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		expect(text).not.toContain('every caller and dependent');

		const [, steps] =
			/^## Find every place to update\n\n(Before a rename, move or signature change, .*?)^## /ms.exec(
				text,
			)!;
		expect(steps).toContain('`symbol.id` from the analysis');
		expect(steps).toContain(
			'api.traceSymbolUsage({ symbolId, limit: 100, offset: 0 })',
		);
		expect(steps).toMatch(
			/^While `summary\.pageInfo\.hasMore` is true, .*`offset` raised by 100\.$/m,
		);
		expect(steps).toMatch(
			/^Then search the whole codebase for the symbol's name, including its own file\./m,
		);
		expect(text).toMatch(
			/^`directDependents` has one entry per file.* can be incomplete/m,
		);
		expect(text).toMatch(
			/^The analysis informs .*: follow "Find every place to update", make the change/m,
		);
	});

	it.each([
		['agent-plugin', 'impact-analysis'],
		['codex', 'impact'],
		['claude', 'impact-analysis'],
	])('should page through the dependents in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		expect(text).toMatch(/api\.getDependents\(\{ .*\blimit: 100 \}\)/);
		expect(text).toMatch(
			/^When `dependents\.pagination\.hasMore` is true, .*`offset: 100`.* say that the list is partial\.$/m,
		);
	});

	it.each([
		['agent-plugin', 'impact-analysis'],
		['codex', 'impact'],
		['claude', 'impact-analysis'],
		['claude', 'impact'],
	])('should rate symbols that are not exported in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		const command = skill === 'impact' && host === 'claude';
		const source = command
			? 'that number'
			: 'the file counts in the rule of thumb below, and give that number as the reason';
		expect(text).toContain(
			`\`breakingChangeRisk\` is missing when the symbol isn't exported. Then count the \`directDependents\` whose \`relationshipType\` isn't \`IMPORTS\`, take the level from ${source}`,
		);
		// Each level has to come with its own count
		if (command) {
			expect(text).toContain(
				'take the level from that number (fewer than 5 is low, 5 to 15 medium, more than 15 high)',
			);
		} else {
			expect(text).toMatch(/^- \*\*Low\*\*: fewer than 5 files\b/m);
			expect(text).toMatch(/^- \*\*Medium\*\*: 5 to 15 files\b/m);
			expect(text).toMatch(/^- \*\*High\*\*: more than 15 files\b/m);
		}
		expect(text).toMatch(/\bleave (out the `IMPORTS`|those) entries\b/);
		expect(text).toContain(
			"the scope and test counts include files that only import the symbol's file",
		);
		expect(text).toMatch(
			/public method of an exported class is usually marked as not exported too.*outside the project may still use it/i,
		);
	});

	it('should leave out empty recommendations in claude impact', () => {
		run('--host', 'claude', '--out', out);
		expect(read('impact/SKILL.md')).toMatch(
			/^- \*\*Recommendations\*\*: leave the heading out when there are none$/m,
		);
	});

	it('should say that the dependents can be incomplete in claude impact', () => {
		run('--host', 'claude', '--out', out);
		expect(read('impact/SKILL.md')).toMatch(
			/^- \*\*Dependents\*\*: one entry per file\. .* can be incomplete, so say that\./m,
		);
	});

	it.each([
		['agent-plugin', 'dead-code'],
		['codex', 'unused'],
		['claude', 'unused'],
	])('should say what was not checked in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		expect(text).toMatch(
			/^- Test files\n- Entry points: `\{index,main,server,cli,app,start\}\.\{ts,js,mjs,cjs\}` .*`bin\/`.*\n- Everything in folders .*`tools\/`.*`filters\/`$/m,
		);
		expect(text).toMatch(/no unused exports in the files that were checked/i);
		expect(text).not.toMatch(/congratulate|No unused exports found/i);
	});

	it.each([
		['agent-plugin', 'dead-code'],
		['codex', 'unused'],
		['claude', 'unused'],
	])('should report only what the result tells in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		// Core sends the same reason and confidence for every symbol
		expect(text).not.toMatch(/\bconfidence\b|<reason>|`reason`|\breasons\b/);
		expect(text).toMatch(
			/^1\. \*\*Summary\*\*.*(only when `pagination\.hasMore` is false|`pagination\.hasMore` is true, leave out the counts per kind)/m,
		);
	});

	it.each([
		['agent-plugin', 'dependency-analysis'],
		['codex', 'deps'],
		['claude', 'deps'],
	])('should say how long the cycles can be in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		expect(text).toContain(
			'api.findCircularDependencies({ filePath, maxCycleLength: 6 })',
		);
		// The API can stop before it reaches the file and doesn't say so
		expect(text).toMatch(
			/^4\. \*\*Cycles\*\*.*\bempty, .*none found \(up to 6 files\).*\bthere are no cycles\./m,
		);
		expect(text).not.toMatch(/no cycles of up to/);
		expect(text).toMatch(
			/ search can stop before it reaches this file, and the response doesn't say so\./,
		);
		expect(text).toMatch(
			/ if it finds none, still report the cycles you found before\.$/m,
		);
		expect(text).toMatch(
			/^4\. \*\*Cycles\*\*.* Otherwise say that there may be more, even with fewer than 50: .*\bany list can be incomplete$/m,
		);
		expect(text).toMatch(
			/ found only some of this file's cycles\. So any list can be incomplete, not only an empty one or one with 50\.$/m,
		);
		expect(text).toMatch(
			/^A search returns at most 50 cycles, the longest first/m,
		);
		expect(text).toMatch(/^1\. .*count each file and package once$/m);
		expect(text).not.toMatch(/✓ none(?! found)/);
		expect(text).toMatch(
			/asks specifically about circular dependencies, .*once more with `maxCycleLength: 10` instead of 6\. Then say "up to 10 files"/,
		);
	});

	it('should show an empty cycle search as none found in claude deps', () => {
		run('--host', 'claude', '--out', out);
		expect(read('deps/SKILL.md')).toMatch(
			/^Cycles +✓ none found \(up to 6 files\)$/m,
		);
	});

	it.each([
		['agent-plugin', 'dependency-analysis'],
		['codex', 'deps'],
		['claude', 'deps'],
	])('should say what import lists miss in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		expect(text).toMatch(
			/Cycles, internal files and indirect files come only from imports that Constellation could match to a file in the project\. An import it can't match counts as an external package, or is in neither list\. So in any language, an empty list only means that none were found\. Say so when you report one\. `directDependents` also covers calls and references\.$/m,
		);
		expect(text).toMatch(
			/^3\. \*\*External\*\*: .* without the project's own code: see "What the lists cover"$/m,
		);
		expect(text).toMatch(
			/^If a name under external packages starts with a dot, or matches a folder or module of the project, it is the project's own code\. .*cycles and indirect files through it are missing\.$/m,
		);
	});

	it.each([
		['agent-plugin', 'dependency-analysis'],
		['codex', 'deps'],
		['claude', 'deps'],
	])('should name the imports that are missed in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		expect(text).toMatch(
			/^- \*\*Go, Java, C# and Swift\*\*: files often use each other without an import .* In Go and Swift, .* leads to a folder, so it is in neither list\.$/m,
		);
		expect(text).toMatch(
			/^- \*\*Python\*\*: .* only from the project root\. In a `src\/` layout, .* counts as external\. .*`__init__\.py`, not to the module\.$/m,
		);
		expect(text).toMatch(
			/^- \*\*TypeScript and JavaScript\*\*: .*`src\/\*` is not matched when `tsconfig\.json` has no `baseUrl`\. Aliases that start with `@` or `~` don't need it\. A `\.js` file imported from a `\.ts` file isn't matched either\.$/m,
		);
	});

	it.each([
		['agent-plugin', 'impact-analysis'],
		['codex', 'impact'],
		['claude', 'impact-analysis'],
	])('should say what indirect files miss in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const [, section] = /^## Go wider\n\n(.*?)^## /ms.exec(
			read(`${skill}/SKILL.md`),
		)!;
		expect(section).toMatch(
			/^Indirect files come only from imports that Constellation could match to a file in the project\. .* in any language, `dependents\.transitiveDependents` can miss files, and an empty list only means that none were found\. .*Go, Java, C# and Swift .*Python `src\/` layout, .*TypeScript path aliases .*without a `baseUrl`\. `dependents\.directDependents` and the analysis above also cover calls and references\.$/m,
		);
	});

	const SETUP_ERRORS = '`AUTH_ERROR` and `PROJECT_NOT_INDEXED`';

	it.each([
		['agent-plugin', 'architecture-overview'],
		['agent-plugin', 'dead-code'],
		['agent-plugin', 'dependency-analysis'],
		['codex', 'architecture'],
		['codex', 'unused'],
		['codex', 'deps'],
	])(
		'should not follow the guidance of setup errors in %s %s',
		(host, skill) => {
			run('--host', host, '--out', out);
			const troubleshooting =
				host === 'codex'
					? '`$constellation:troubleshooting`'
					: 'the `constellation-troubleshooting` skill';
			expect(read(`${skill}/SKILL.md`)).toContain(
				`\nFor ${SETUP_ERRORS}, use ${troubleshooting}, because `,
			);
		},
	);

	it.each([
		['agent-plugin', 'impact-analysis', 'the `constellation-troubleshooting`'],
		['codex', 'impact', '`$constellation:troubleshooting`'],
		['claude', 'impact-analysis', 'the `constellation-troubleshooting`'],
	])('should send setup errors on in %s %s', (host, skill, troubleshooting) => {
		run('--host', host, '--out', out);
		const step = nextStep(
			`${skill}/SKILL.md`,
			'`AUTH_ERROR` or `PROJECT_NOT_INDEXED`',
		);
		expect(step).toContain(`suggest ${troubleshooting}`);
	});

	it.each(['architecture', 'deps', 'impact', 'unused'])(
		'should report setup errors with their own line in claude %s',
		(skill) => {
			run('--host', 'claude', '--out', out);
			const [, lines] =
				/\breport exactly this line instead, using the first one that fits:\n\n(.*)$/s.exec(
					read(`${skill}/SKILL.md`),
				)!;
			expect(lines.trim().split('\n')).toEqual([
				expect.stringMatching(
					/^- `AUTH_ERROR` with `Custom address` in `error\.guidance\[0\]`: `✗ AUTH_ERROR · .* · only if you trust that address, set CONSTELLATION_ACCESS_KEY to a key from that server in one terminal, /,
				),
				expect.stringMatching(
					/^- `AUTH_ERROR` with `\[MISSING\]` in `error\.guidance\[0\]`: `✗ AUTH_ERROR · No usable access key was found · const auth,/,
				),
				expect.stringMatching(
					/^- Any other `AUTH_ERROR`: `✗ AUTH_ERROR · Your access key wasn't accepted · const auth,/,
				),
				expect.stringMatching(
					/^- `PROJECT_NOT_INDEXED`: `✗ PROJECT_NOT_INDEXED · .* · check projectId in constellation\.json\b/,
				),
			]);
		},
	);

	it.each([
		['agent-plugin', 'constellation-status/SKILL.md'],
		['agent-plugin', 'constellation-troubleshooting/SKILL.md'],
		['agent-plugin', 'constellation-troubleshooting/references/error-codes.md'],
		['claude', 'constellation-troubleshooting/SKILL.md'],
		['claude', 'constellation-troubleshooting/references/error-codes.md'],
	])('should say where the structured error is in %s %s', (host, file) => {
		run('--host', host, '--out', out);
		expect(
			read(file).match(
				/^Some apps show only the structured part of a failed call\. There, `error` is just the message, and the other fields are in `errorDetails`/gm,
			),
		).toHaveLength(1);
	});

	it('should name only the structured error fields for codex', () => {
		run('--host', 'codex', '--out', out);
		for (const file of files()) {
			expect(`${file}: ${read(file)}`).not.toMatch(
				/\berror\.[a-z]|structured part|formattedMessage/,
			);
		}
		expect(read('troubleshooting/references/error-codes.md')).toMatch(
			/^interface ErrorResponse \{\n {2}success: false;\n {2}error: string;.*\n {2}errorDetails: \{\n {4}code: string;/m,
		);
		expect(read('troubleshooting/SKILL.md')).toContain(
			'read `errorDetails.code` in its response',
		);
		for (const skill of ['status', 'diagnose']) {
			expect(read(`${skill}/SKILL.md`)).toContain(
				'The codes in the table are in `errorDetails.code`.',
			);
		}
	});

	describe.each(HOSTS)('every skill for %s', (host) => {
		beforeEach(() => {
			run('--host', host, '--out', out);
		});
		const markdown = () => files().filter((file) => file.endsWith('.md'));

		it('should not link a missing key to EXECUTION_ERROR', () => {
			for (const file of markdown()) {
				const text = read(file);
				expect(`${file}: ${text}`).not.toMatch(/not initialized/i);
				for (const line of text.split('\n')) {
					if (!line.includes('EXECUTION_ERROR')) continue;
					expect(`${file}: ${line}`).not.toMatch(
						/access key|\bauth\b|\[MISSING\]/i,
					);
				}
			}
		});

		it('should name no other key file than the one the server reads', () => {
			for (const file of markdown()) {
				for (const [mention] of read(file).matchAll(/~\/[\w./-]*\.json/g)) {
					expect(`${file}: ${mention}`).toBe(`${file}: ${KEY_FILE}`);
				}
			}
		});

		it('should say that the CLI reads the key only from the variable', () => {
			let found = 0;
			for (const file of markdown()) {
				for (const [, rest] of read(file).matchAll(
					/\bCLI reads the key(.{0,40})/g,
				)) {
					found += 1;
					expect(`${file}: ${rest}`).toMatch(
						/: {2}only from the (?:environment )?variable\b/,
					);
				}
			}
			expect(found).toBeGreaterThanOrEqual(2);
		});

		it('should not report the fixed quality figures', () => {
			for (const file of markdown()) {
				expect(read(file)).not.toMatch(
					/includeMetrics|maintainability|complexity|\bquality\b/i,
				);
			}
		});

		it('should not mention frameworks, which are never detected', () => {
			for (const file of markdown()) {
				expect(read(file)).not.toMatch(
					/metadata\.frameworks|<frameworks>|languages, frameworks/,
				);
			}
		});

		it('should ask the user before each command that indexes', () => {
			let found = 0;
			for (const file of markdown()) {
				for (const line of read(file).split('\n')) {
					// The overview only suggests the command to the user, and the
					// other two have "ask the user" elsewhere
					if (
						/\bsuggest running `|^\*\*Before you run `\w+ index`:\*\* ask the user every time|^- run `\w+ index --wait`, every time/.test(
							line,
						)
					) {
						continue;
					}
					// Each command needs its own question
					const parts = line.split(
						/\b(?:run|running|rebuild with) `\w+ index\b/i,
					);
					for (const before of parts.slice(0, -1)) {
						found += 1;
						expect(`${file}: ${before}`).toMatch(/\bask\b/i);
					}
				}
			}
			// Troubleshooting and its error reference are part of every host
			expect(found).toBeGreaterThanOrEqual(12);
		});

		it('should wait for the server in every run of the index', () => {
			// Text that only names the command, or suggests it to the user
			const allowed = [
				/\*\*Before you run `\w+ index`:\*\*/,
				/\bsuggest running `\w+ index`/,
				/\bwhat else to expect from `\w+ index`/,
				/\bits `const` shorthand \(`const auth`, `const index`\)/,
				/⚠ .* · const index(?=`|$)/, // a line of a report to the user
			];
			let found = 0;
			for (const file of markdown()) {
				for (const line of read(file).split('\n')) {
					const rest = allowed.reduce(
						(text, pattern) => text.replace(pattern, ''),
						line.replace(
							/`(?:constellation|const) index (?:--full )?--wait`/g,
							() => {
								found += 1;
								return '';
							},
						),
					);
					expect(`${file}: ${rest}`).not.toMatch(
						/(?:\b(?:constellation|const)|@constellationdev\/cli\S*) index\b/i,
					);
				}
			}
			// Troubleshooting alone has five, and its error reference seven
			expect(found).toBeGreaterThanOrEqual(12);
		});

		it('should have the user run the commands that ask questions', () => {
			// Everything a skill may say about the two commands. Any other
			// wording could make the agent run them
			const allowed = [
				/\bDon't run `\w+ auth` or `\w+ init` yourself\./,
				/\bafter running `\w+ auth`/,
				/\bfiles `\w+ init` created\b/,
				/\(written with the CLI's `const` shorthand, as in `const auth`\)/,
				/\bits `const` shorthand \(`const auth`, `const index`\)/,
				/✗ .* · const auth\b/, // a line of a report to the user
				/^- Don't suggest `\w+ auth`: it signs in to the default /,
				/^ {2}- Step 2: don't suggest `\w+ auth`(?= or the |\. The key must come from that server\b)/,
				/^ {2}- Step 3: skip it if `constellation\.json` already exists\. `\w+ init` writes the file again without `apiUrl`, /,
				/^- The old last four .* `\w+ auth` only updates the variable /,
			];
			let found = 0;
			for (const file of markdown()) {
				for (const [line] of read(file).matchAll(
					/^.*(?:\b(?:constellation|const)|@constellationdev\/cli\S*) (?:auth|init)\b.*$/gim,
				)) {
					const rest = allowed.reduce(
						(text, pattern) => text.replace(pattern, ''),
						line.replace(
							/\bask the user to run `\w+ (?:auth|init)` in their own terminal\b/gi,
							() => {
								found += 1;
								return '';
							},
						),
					);
					expect(`${file}: ${rest}`).not.toMatch(
						/(?:\b(?:constellation|const)|@constellationdev\/cli\S*) (?:auth|init)\b/i,
					);
				}
			}
			// Troubleshooting alone has three, and its error reference five
			expect(found).toBeGreaterThanOrEqual(8);
		});
	});

	it.each([
		['agent-plugin', 'constellation-get-started'],
		['codex', 'get-started'],
	])('should check the result of the setup in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		expect(read(`${skill}/SKILL.md`)).toMatch(
			/^3\. .*`constellation init`.*project ID.*Check that `constellation\.json` exists before you go on\./m,
		);
	});

	/** The cells of the table row for `label`. */
	const row = (file: string, label: string) => {
		const rows = read(file)
			.split('\n')
			.map((line) => line.split('|').map((cell) => cell.trim()))
			.filter((cells) => cells.includes(label));
		expect(rows).toHaveLength(1);
		return rows[0].slice(1, -1);
	};
	/** The last cell of the table row for `label`, which says what to do. */
	const nextStep = (file: string, label: string) => row(file, label).at(-1)!;

	it.each([
		[
			'agent-plugin',
			'constellation-status',
			'the `constellation-troubleshooting` skill',
		],
		['codex', 'status', '`$constellation:troubleshooting`'],
		['codex', 'diagnose', '`$constellation:troubleshooting`'],
	])(
		'should say what a first index does in %s %s',
		(host, skill, troubleshooting) => {
			run('--host', host, '--out', out);
			const step = nextStep(`${skill}/SKILL.md`, 'Not indexed');
			// A status check during the first index ends up in this row too
			expect(step).toMatch(
				/^If an index is still running, check again later\. .* Otherwise, ask the user, then run `\w+ index --wait`\. Say that it runs `git pull` first\./,
			);
			expect(step).toContain(
				` later. ${CUSTOM_INDEX} in ${troubleshooting}. Otherwise, ask `,
			);
			expect(step).toContain(
				`For a first index, also say what it uploads: see "Project and index" in ${troubleshooting}`,
			);
		},
	);

	it.each([
		[
			'agent-plugin',
			'constellation-status',
			'the `constellation-troubleshooting` skill',
		],
		['codex', 'status', '`$constellation:troubleshooting`'],
		['codex', 'diagnose', '`$constellation:troubleshooting`'],
	])(
		'should reopen after a new key in %s %s',
		(host, skill, troubleshooting) => {
			run('--host', host, '--out', out);
			const tool =
				host === 'codex' ? 'mcp__constellation__code_intel' : 'code_intel';
			const error = host === 'codex' ? 'errorDetails' : 'error';
			// The first row that fits counts, so the order matters too
			const rows = read(`${skill}/SKILL.md`)
				.split('\n')
				.filter((line) => /^\| [^|]*`AUTH_ERROR`/.test(line))
				.map((line) => line.split('|').map((cell) => cell.trim()))
				.map(([, outcome, , , access]) => [outcome, access]);
			expect(rows).toEqual([
				[
					`\`AUTH_ERROR\` with \`Custom address\` in \`${error}.guidance[0]\``,
					'Custom address',
				],
				[
					`\`AUTH_ERROR\` with \`[MISSING]\` in \`${error}.guidance[0]\``,
					'No key',
				],
				['Any other `AUTH_ERROR`', 'Key rejected'],
			]);
			expect(nextStep(`${skill}/SKILL.md`, 'Custom address')).toBe(
				`Show the user that address and ask whether they trust it, before you suggest a key: see "Access key and permissions" in ${troubleshooting}`,
			);
			for (const label of ['Key rejected', 'No key']) {
				expect(nextStep(`${skill}/SKILL.md`, label)).toBe(
					`Ask the user to run \`constellation auth\` in their own terminal, then call the \`${tool}\` tool again. If the error comes back, reopen the assistant from a new terminal: see "Access key and permissions" in ${troubleshooting}`,
				);
			}
		},
	);

	describe.each([
		[
			'agent-plugin',
			'constellation-troubleshooting',
			'the `constellation-troubleshooting` skill',
			'the MCP server',
		],
		['codex', 'troubleshooting', '`$constellation:troubleshooting`', 'Codex'],
		[
			'claude',
			'constellation-troubleshooting',
			'the `constellation-troubleshooting` skill',
			'Claude Code',
		],
	])('error reference for %s', (host, skill, troubleshooting, app) => {
		const file = `${skill}/references/error-codes.md`;

		beforeEach(() => {
			run('--host', host, '--out', out);
		});

		it('should say what indexing does before the first table', () => {
			const [intro] = read(file).split('\n## ');
			expect(intro).toMatch(
				/^Ask the user every time before you run `\w+ index --wait`, and say that it runs `git pull` on the current branch\./m,
			);
			expect(intro).toContain(
				`For a first index, also say what it uploads: see "Project and index" in ${troubleshooting}.`,
			);
		});

		it('should lead to the rule for a custom address before the first table', () => {
			const [intro] = read(file).split('\n## ');
			expect(intro).toContain(`\n${CUSTOM_INDEX} in ${troubleshooting}.\n`);
		});

		it.each(['`PROJECT_NOT_INDEXED`', '`BRANCH_NOT_FOUND`'])(
			'should ask before a first index for %s',
			(label) => {
				expect(nextStep(file, label)).toMatch(
					/\bask the user, then run `\w+ index --wait`/i,
				);
			},
		);

		it.each([
			['`NOT_CONFIGURED`', 'Once the file is repaired,'],
			['`API_UNREACHABLE`', 'If you change `apiUrl`,'],
			['`PROJECT_NOT_INDEXED`', 'If you change `projectId`,'],
		])('should restart after a configuration change for %s', (label, when) => {
			expect(nextStep(file, label)).toContain(`${when} restart ${app}`);
		});

		it.each(['`AUTH_ERROR`', '`AUTH_EXPIRED`'])(
			'should reopen after a new key for %s',
			(label) => {
				expect(nextStep(file, label)).toMatch(
					/ auth` in their own terminal, then call the `\w+` tool again\. If the error comes back, reopen the assistant from a new terminal: /,
				);
				expect(nextStep(file, label)).toContain(
					`: see "Access key and permissions" in ${troubleshooting}`,
				);
			},
		);

		it('should check the address first for AUTH_EXPIRED', () => {
			expect(nextStep(file, '`AUTH_EXPIRED`')).toMatch(
				/^If `error(?:Details)?\.guidance\[0\]` says `Custom address`, first see "Access key and permissions" .*\. Otherwise, ask the user to run /,
			);
		});

		it('should name both causes of AUTH_ERROR and check the address first', () => {
			const [, cause, step] = row(file, '`AUTH_ERROR`');
			expect(cause).toMatch(
				/^There is no usable access key, or the key was rejected\. `error(?:Details)?\.guidance\[0\]` says which$/,
			);
			expect(step).toMatch(
				/^If that line says `Custom address`, first see "Access key and permissions" .*\. Otherwise, ask the user to run /,
			);
		});

		it('should say that INTERNAL_ERROR can be an error in the code', () => {
			const [, cause, step] = row(file, '`INTERNAL_ERROR`');
			expect(cause).toMatch(
				/^An error in the code itself, such as a TypeError,/,
			);
			expect(step).toMatch(
				/^Read `error(?:Details)?\.message` and fix the code if that is the cause\. A TypeError often means that `await` is missing before an `api` call\./,
			);
		});

		it('should say what to check for EXECUTION_ERROR', () => {
			const step = nextStep(file, '`EXECUTION_ERROR`');
			expect(step).toMatch(
				/^Read `error(?:Details)?\.message`, then check the method name, the parameters and the syntax$/,
			);
			expect(step).not.toContain('await');
		});

		it('should lead from a missing key to the access key section', () => {
			expect(nextStep(`${skill}/SKILL.md`, '`AUTH_ERROR`, `AUTHZ_ERROR`')).toBe(
				'Access key and permissions',
			);
		});

		it('should rebuild and restart after adding a language', () => {
			const step = nextStep(file, '`UNSUPPORTED_LANGUAGE`');
			expect(step).toMatch(
				/\bask the user, then add the extension, commit it, run `\w+ index --full --wait` and restart /,
			);
			expect(step).toContain(`and restart ${app}. Without \`--full\``);
		});
	});

	it.each([
		[[]],
		[['--host', 'claude']],
		[['--host', 'unknown', '--out', 'x']],
		[['--host', 'claude', '--out', 'x', '--unknown']],
	])('should print the usage for %j', (args) => {
		const { status, stderr } = run(...args);
		expect(status).toBe(2);
		expect(stderr).toContain('Usage:');
		expect(fs.readdirSync(temp)).toEqual([]);
	});

	it('should export the shared text unchanged for agent-plugin', () => {
		run('--host', 'agent-plugin', '--out', out);
		for (const file of files()) {
			const shared = fs.readFileSync(path.resolve('skills', file), 'utf8');
			expect(read(file).replace(/<!-- Generated .* -->\n\n/, '')).toBe(shared);
		}
	});

	it('should use the Claude tool name, arguments and commands', () => {
		run('--host', 'claude', '--out', out);
		for (const skill of HOST_SKILLS.claude) {
			const text = read(`${skill}/SKILL.md`);
			expect(text).toContain(`allowed-tools: ${CLAUDE_TOOL}`);
			expect(text).toContain(`the \`${CLAUDE_TOOL}\` tool`);
			expect(text).not.toContain('`code_intel`');
			expect(text).not.toMatch(/constellation (auth|init|index)\b/);
		}
		expect(read('impact/SKILL.md')).toContain('const symbolName = "$symbol";');
		expect(read('impact/SKILL.md')).toContain('const filePath = "$path";');
		expect(read('deps/SKILL.md').match(/filePath = "\$path"/g)).toHaveLength(2);
		expect(read('unused/SKILL.md')).toContain('"$ARGUMENTS".trim()');
		expect(read('diagnose/SKILL.md')).toContain(
			'✦ >_CONSTELLATION://CODE_INTEL · diagnose',
		);
	});

	it('should use the Codex names and add its UI metadata', () => {
		run('--host', 'codex', '--out', out);
		for (const skill of HOST_SKILLS.codex) {
			expect(read(`${skill}/SKILL.md`)).toContain(`name: ${skill}\n`);
			expect(read(`${skill}/SKILL.md`)).not.toContain('`code_intel`');
			expect(read(`${skill}/agents/openai.yaml`)).toContain('display_name:');
		}
		expect(read('troubleshooting/SKILL.md')).toContain(
			'`$constellation:diagnose`',
		);
		expect(read('status/agents/openai.yaml')).toContain(
			'allow_implicit_invocation: false',
		);
	});
});
