import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	jest,
} from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { areSkillsEnabled, loadSkillCatalog } from '../../src/skills.js';

// Importing the server pulls in worker-path, which uses import.meta.url
jest.mock('../../src/code-mode/worker-path.js', () => ({
	WORKER_PATH: '/mocked/path/sandbox-worker.js',
}));

describe('areSkillsEnabled', () => {
	it.each<[string[], boolean]>([
		[[], false],
		[['--skills'], true],
		[['--no-skills'], false],
		[['--skills', '--no-skills'], false],
		[['--no-skills', '--skills'], false],
		[['--version', '--unknown', 'skills'], false],
		[['--unknown', '--skills'], true],
	])('should read %j as %s', (args, expected) => {
		expect(areSkillsEnabled(args)).toBe(expected);
	});
});

describe('loadSkillCatalog', () => {
	let root: string;

	const addSkill = async (name: string, text: string) => {
		await fs.mkdir(path.join(root, name));
		await fs.writeFile(path.join(root, name, 'SKILL.md'), text);
	};

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-'));
	});

	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	it('should continue without skills when the folder is missing', async () => {
		const missing = path.join(root, 'missing');
		await expect(loadSkillCatalog(missing)).resolves.toBeUndefined();
		expect(console.error).toHaveBeenCalledWith(
			'[CONSTELLATION] Continuing without skills:',
			expect.any(Error),
		);
	});

	it('should continue without skills when the folder is empty', async () => {
		await expect(loadSkillCatalog(root)).resolves.toBeUndefined();
		expect(console.error).toHaveBeenCalledWith(
			expect.stringContaining('No skills found'),
		);
	});

	it('should leave out a broken skill, log it and serve the rest', async () => {
		await addSkill('good', '---\nname: good\ndescription: Works.\n---\n\nHi\n');
		await addSkill('broken', 'no frontmatter\n');
		const catalog = await loadSkillCatalog(root);
		expect(catalog?.entries.map((entry) => entry.uri)).toEqual([
			'skill://good/SKILL.md',
		]);
		expect(console.error).toHaveBeenCalledWith(
			expect.stringContaining('Skill problem in broken'),
		);
	});
});
