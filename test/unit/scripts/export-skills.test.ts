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

	const run = (...args: string[]) => {
		// Started elsewhere: the script must find the skills by its own location
		const { status, stdout, stderr } = spawnSync(
			process.execPath,
			[SCRIPT, ...args],
			{ cwd: temp, encoding: 'utf8' },
		);
		return { status, stdout, stderr };
	};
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
			for (const file of files()) expect(read(file)).not.toContain('\r');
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
