#!/usr/bin/env node
/**
 * Writes a plugin's copies of the shared skills in `skills/`.
 *
 *   node scripts/export-skills.mjs --host <claude|codex|agent-plugin> --out <dir> [--check]
 *
 * `--out` is the plugin's skills folder. With `--check` nothing is written.
 * Either way the folder must end up holding exactly the exported files: any
 * difference left is listed and the exit code is 1. Extra files are never
 * deleted, only listed.
 *
 * What differs per host lives in `skill-hosts/<host>.mjs`, which exports:
 *   skills     output skill name -> { from, frontmatter?, body?(skill), files? }
 *   transform  optional rewrite applied to every exported Markdown file
 */

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import agentPlugin from './skill-hosts/agent-plugin.mjs';
import claude from './skill-hosts/claude.mjs';
import codex from './skill-hosts/codex.mjs';
import { parseSkill } from './skill-hosts/shared-skill.mjs';

const HOSTS = { claude, codex, 'agent-plugin': agentPlugin };
const USAGE = `Usage: node scripts/export-skills.mjs --host <${Object.keys(HOSTS).join('|')}> --out <dir> [--check]`;
const SKILLS_DIR = fileURLToPath(new URL('../skills', import.meta.url));
const GENERATED =
	'<!-- Generated from the skills in constellation-mcp by scripts/export-skills.mjs. Do not edit. -->';

/** Every non-directory under `root` as sorted `/`-separated relative paths. */
async function listFiles(root) {
	const entries = await readdir(root, { recursive: true, withFileTypes: true });
	return entries
		.filter((entry) => !entry.isDirectory())
		.map((entry) =>
			path
				.relative(root, path.join(entry.parentPath ?? entry.path, entry.name))
				.split(path.sep)
				.join('/'),
		)
		.sort();
}

/** One shared skill's files, keyed by path, with LF line endings. */
async function readSharedSkill(name) {
	const root = path.join(SKILLS_DIR, name);
	const files = new Map();
	for (const file of await listFiles(root)) {
		if (path.basename(file).startsWith('.')) continue; // e.g. .DS_Store
		const text = await readFile(path.join(root, file), 'utf8');
		files.set(file, text.replaceAll('\r\n', '\n'));
	}
	return files;
}

/** All of a host's files: path below `--out` -> content. */
async function renderHost({ skills, transform = (markdown) => markdown }) {
	const output = new Map();
	for (const [name, target] of Object.entries(skills)) {
		const shared = await readSharedSkill(target.from);
		const skill = parseSkill(shared.get('SKILL.md'));
		const frontmatter = target.frontmatter ?? skill.frontmatter;
		const body = transform((target.body?.(skill) ?? skill.body).trim());

		output.set(
			`${name}/SKILL.md`,
			`---\n${frontmatter.trim()}\n---\n\n${GENERATED}\n\n${body}\n`,
		);
		for (const [file, text] of shared) {
			if (file === 'SKILL.md') continue;
			// A skill rebuilt from parts of a shared one ships only files it mentions
			if (target.body && !body.includes(file)) continue;
			output.set(`${name}/${file}`, transform(text));
		}
		for (const [file, text] of Object.entries(target.files ?? {})) {
			output.set(`${name}/${file}`, text);
		}
	}
	return output;
}

/** What differs between the expected files and the folder, one line each. */
async function compare(expected, out) {
	const actual = new Set(
		await listFiles(out).catch((error) => {
			if (error.code === 'ENOENT') return [];
			throw error;
		}),
	);
	const differences = [];
	for (const [file, text] of expected) {
		if (!actual.delete(file)) differences.push(`missing: ${file}`);
		else if (
			!(await readFile(path.join(out, file))).equals(Buffer.from(text))
		) {
			differences.push(`changed: ${file}`);
		}
	}
	for (const file of actual) differences.push(`extra: ${file}`);
	return differences.sort();
}

function parseOptions() {
	try {
		const { values } = parseArgs({
			options: {
				host: { type: 'string' },
				out: { type: 'string' },
				check: { type: 'boolean', default: false },
			},
		});
		if (values.out && Object.hasOwn(HOSTS, values.host ?? '')) return values;
	} catch (error) {
		console.error(error.message);
	}
	console.error(USAGE);
	process.exit(2);
}

const { host, out, check } = parseOptions();
const expected = await renderHost(HOSTS[host]);

if (!check) {
	for (const [file, text] of expected) {
		const target = path.join(out, file);
		await mkdir(path.dirname(target), { recursive: true });
		await writeFile(target, text);
	}
}

const differences = await compare(expected, out);
if (differences.length > 0) {
	console.error(
		check
			? `${out} does not match the shared skills for ${host}:`
			: `Exported, but ${out} also holds files that are not part of the export. Remove them:`,
	);
	for (const difference of differences) console.error(`  ${difference}`);
	process.exitCode = 1;
} else {
	console.log(
		`${out} ${check ? 'matches' : 'now holds'} the ${host} skills (${expected.size} files)`,
	);
}
