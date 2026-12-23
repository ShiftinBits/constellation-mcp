#!/usr/bin/env node
/**
 * Writes a plugin's copies of the shared skills in `skills/`.
 *
 *   node scripts/export-skills.mjs --host <claude|codex|agent-plugin> --out <dir> [--check]
 *
 * `--out` is the plugin's skills folder. With `--check` nothing is written.
 * Either way the folder must end up holding exactly the exported files: any
 * difference left is listed and the exit code is 1. Extra files are never
 * deleted, only listed. Nothing is written if the folder contains a symlink,
 * because the export could then change files outside it.
 *
 * What differs per host lives in `skill-hosts/<host>.mjs`, which exports:
 *   skills     output skill name -> { from, frontmatter?, body?(skill), omits?, files? }
 *              `omits` lists the shared `##` sections that `body` leaves out
 *   omits      optional names of the shared skills the host doesn't get
 *   transform  optional rewrite applied to every exported Markdown file
 *
 * A whole shared skill or `##` section that a profile neither uses nor omits
 * fails the export. Nothing notices an edit inside a section that the profile
 * replaces or only partly uses, or to text above the first `##`: after such an
 * edit, check whether the profile needs it too.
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

/**
 * Every non-directory under `root`, as `/`-separated relative path -> whether
 * it is a symlink. Links are not followed.
 */
async function listFiles(root) {
	const entries = await readdir(root, { recursive: true, withFileTypes: true });
	return new Map(
		entries
			.filter((entry) => !entry.isDirectory() && entry.name !== '.DS_Store')
			.map((entry) => [
				path
					.relative(root, path.join(entry.parentPath ?? entry.path, entry.name))
					.split(path.sep)
					.join('/'),
				entry.isSymbolicLink(),
			]),
	);
}

/** Like `listFiles`, for an output folder that may not exist yet. */
async function listOutput(out) {
	try {
		return await listFiles(out);
	} catch (error) {
		if (error.code === 'ENOENT') return new Map();
		throw error;
	}
}

/** One shared skill's files, keyed by path, with LF line endings. */
async function readSharedSkill(name) {
	const root = path.join(SKILLS_DIR, name);
	const files = new Map();
	for (const file of [...(await listFiles(root)).keys()].sort()) {
		if (path.basename(file).startsWith('.')) continue;
		const text = await readFile(path.join(root, file), 'utf8');
		files.set(file, text.replaceAll('\r\n', '\n'));
	}
	return files;
}

/** Throws unless `unused` holds exactly the names a profile `omits`. */
function checkOmitted(what, unused, omits = []) {
	const forgotten = unused.filter((name) => !omits.includes(name));
	if (forgotten.length > 0) {
		throw new Error(
			`${what} neither used nor omitted: ${forgotten.join(', ')}`,
		);
	}
	const stale = omits.filter((name) => !unused.includes(name));
	if (stale.length > 0) {
		throw new Error(`${what} omitted but used or missing: ${stale.join(', ')}`);
	}
}

/** All of a host's files: path below `--out` -> content. */
async function renderHost({ skills, omits, transform = (text) => text }) {
	const sharedNames = (await readdir(SKILLS_DIR, { withFileTypes: true }))
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name);
	const exported = Object.values(skills).map(({ from }) => from);
	checkOmitted(
		'Shared skills',
		sharedNames.filter((name) => !exported.includes(name)),
		omits,
	);

	/** Applies the host's rewrite, which must leave no skill it doesn't have. */
	const rewrite = (file, text) => {
		const markdown = transform(text);
		for (const [, name] of markdown.matchAll(/`([a-z-]+)`/g)) {
			if (sharedNames.includes(name) && !Object.hasOwn(skills, name)) {
				throw new Error(
					`${file} names the shared skill "${name}", which this host doesn't have. Write "the \`${name}\` skill" so it can be renamed`,
				);
			}
		}
		return markdown;
	};

	const output = new Map();
	for (const [name, target] of Object.entries(skills)) {
		const shared = await readSharedSkill(target.from);
		const skill = parseSkill(shared.get('SKILL.md'));
		const frontmatter = target.frontmatter ?? skill.frontmatter;
		const body = rewrite(
			`${name}/SKILL.md`,
			(target.body?.(skill) ?? skill.body).trim(),
		);
		checkOmitted(
			`Sections of ${target.from} for ${name}`,
			skill.unusedSections(),
			target.omits,
		);

		output.set(
			`${name}/SKILL.md`,
			`---\n${frontmatter.trim()}\n---\n\n${GENERATED}\n\n${body}\n`,
		);
		for (const [file, text] of shared) {
			if (file === 'SKILL.md') continue;
			// A skill rebuilt from parts of a shared one ships only files it mentions
			if (target.body && !body.includes(file)) continue;
			output.set(
				`${name}/${file}`,
				file.endsWith('.md')
					? `${GENERATED}\n\n${rewrite(`${name}/${file}`, text)}`
					: text,
			);
		}
		for (const [file, text] of Object.entries(target.files ?? {})) {
			output.set(`${name}/${file}`, text);
		}
	}
	return output;
}

/** What differs between the expected files and the folder, one line each. */
async function compare(expected, out) {
	const actual = await listOutput(out);
	const differences = [];
	for (const [file, text] of expected) {
		if (!actual.has(file)) differences.push(`missing: ${file}`);
		else if (
			!actual.get(file) &&
			!(await readFile(path.join(out, file))).equals(Buffer.from(text))
		) {
			differences.push(`changed: ${file}`);
		}
	}
	for (const [file, isLink] of actual) {
		if (isLink) differences.push(`symlink: ${file}`);
		else if (!expected.has(file)) differences.push(`extra: ${file}`);
	}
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
	const links = [...(await listOutput(out))].filter(([, isLink]) => isLink);
	if (links.length > 0) {
		console.error(`Nothing was exported, because ${out} contains symlinks:`);
		for (const [file] of links) console.error(`  ${file}`);
		process.exit(1);
	}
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
