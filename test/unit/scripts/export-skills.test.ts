import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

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
			expect(read('architecture/SKILL.md')).toContain('7. **Observations**');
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
			/^\d\. .*\bask\b.*\bcommitting\b.*which branch is checked out/im,
		);
		expect(text).toMatch(
			/^\d\. .*\bask\b.*index` for the first time.*type annotations.*not the source files/im,
		);
	});

	it('should ask before each setup step in claude', () => {
		run('--host', 'claude', '--out', out);
		const text = read('constellation-troubleshooting/SKILL.md');
		const [, steps] = /^Ask the user.* before you:\n\n((?:- .*\n)+)/m.exec(
			text,
		)!;
		expect(steps).toMatch(/^- install /m);
		expect(steps).toMatch(/^- commit .*which branch is checked out/m);
		expect(steps).toMatch(
			/^- run .*index` for the first time.*type annotations.*not the source files/m,
		);
	});

	it.each([
		['agent-plugin', 'constellation-troubleshooting'],
		['codex', 'troubleshooting'],
		['claude', 'constellation-troubleshooting'],
	])('should ask before a first index in %s %s', (host, skill) => {
		run('--host', host, '--out', out);
		const text = read(`${skill}/SKILL.md`);
		expect(text).toMatch(
			/^2\. If the project has never been indexed, ask the user before you run `\w+ index`\./m,
		);
		expect(text).toMatch(
			/ has no index yet\. Ask the user, then run `\w+ index` on that branch\.$/m,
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

	const ERROR_CODES = 'references/error-codes.md';
	it.each([
		['agent-plugin', 'constellation-status/SKILL.md', 'Not indexed'],
		['codex', 'status/SKILL.md', 'Not indexed'],
		['codex', 'diagnose/SKILL.md', 'Not indexed'],
		...[
			['agent-plugin', `constellation-troubleshooting/${ERROR_CODES}`],
			['codex', `troubleshooting/${ERROR_CODES}`],
			['claude', `constellation-troubleshooting/${ERROR_CODES}`],
		].flatMap(([host, file]) => [
			[host, file, '`PROJECT_NOT_INDEXED`'],
			[host, file, '`BRANCH_NOT_FOUND`'],
		]),
	])('should ask before a first index in %s %s: %s', (host, file, label) => {
		run('--host', host, '--out', out);
		const rows = read(file)
			.split('\n')
			.map((line) => line.split('|').map((cell) => cell.trim()))
			.filter((cells) => cells.includes(label));
		expect(rows).toHaveLength(1);
		// The last cell of the row says what to do
		expect(rows[0].at(-2)).toMatch(/\bask the user\b.*\brun.* `\w+ index`/i);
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
