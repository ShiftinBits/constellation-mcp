/**
 * Helpers for building a host's skill from a shared one. Each throws when the
 * shared text no longer has what a profile relies on.
 */

/** Replaces the one place `from` appears in. */
export function replaceOnce(text, from, to) {
	const parts = text.split(from);
	if (parts.length !== 2) {
		throw new Error(`Expected exactly one ${JSON.stringify(from)}`);
	}
	return parts.join(to);
}

/**
 * Rewrites every "the `name` skill" using `references`, which must cover each
 * skill that is mentioned.
 */
export function renameSkillReferences(markdown, references) {
	return markdown.replace(/the `([a-z-]+)` skill/g, (_, name) => {
		if (!Object.hasOwn(references, name)) {
			throw new Error(`No reference is defined for the skill "${name}"`);
		}
		return references[name];
	});
}

/**
 * Rewrites every "restart the MCP server" to name the app the user restarts.
 * Any other wording after "restart" would reach the user as it is, so it fails.
 */
export function renameRestarts(markdown, app) {
	const result = markdown.replace(
		/\b([Rr]estart) the MCP server\b/g,
		(_, restart) => `${restart} ${app}`,
	);
	for (const [text, next] of result.matchAll(/\brestart\w*(.{0,40})/gi)) {
		if (!next.startsWith(` ${app}`)) {
			throw new Error(
				`Write "restart the MCP server" instead of ${JSON.stringify(text)}`,
			);
		}
	}
	return result;
}

/** The start of a code block, which may share its line with list markers. */
const FENCE_OPEN = /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_CLOSE = /^\s*(`{3,}|~{3,})\s*$/;

/** The `##` sections of a Markdown text by heading, ignoring code blocks. */
function splitSections(body) {
	const sections = new Map();
	let heading;
	let fence;
	// Every section after the open block would count as part of it
	const failOpenBlock = () => {
		throw new Error(`A code block is never closed, after "${heading}"`);
	};
	for (const line of body.split(/^/m)) {
		if (!fence) {
			fence = FENCE_OPEN.exec(line)?.[1];
		} else if (FENCE_CLOSE.exec(line)?.[1].startsWith(fence)) {
			fence = undefined;
		} else if (FENCE_OPEN.exec(line)?.[1].startsWith(fence)) {
			// The end of this block would be taken for the end of the open one
			failOpenBlock();
		}
		if (!fence && line.startsWith('## ')) {
			heading = line.slice(3).trim();
			if (sections.has(heading)) {
				throw new Error(`Two sections are called "${heading}"`);
			}
			sections.set(heading, '');
		}
		if (heading) sections.set(heading, sections.get(heading) + line);
	}
	if (fence) failOpenBlock();
	return sections;
}

/** Splits a `SKILL.md` into frontmatter, body and `##` sections. */
export function parseSkill(text) {
	const match = /^---\n(.*?)\n---\n(.*)$/s.exec(text);
	if (!match) throw new Error('SKILL.md has no frontmatter');
	const [, frontmatter, body] = match;

	const sections = splitSections(body);
	const unused = new Set(sections.keys());
	const section = (heading) => {
		if (!sections.has(heading)) throw new Error(`No section "${heading}"`);
		unused.delete(heading);
		return sections.get(heading);
	};

	return {
		frontmatter,
		/** The headings of the sections nothing has read yet. */
		unusedSections: () => [...unused],
		/** The whole text below the frontmatter. */
		get body() {
			unused.clear();
			return body;
		},
		/** A `##` section, heading included. */
		section,
		/** A `##` section without its heading. */
		content: (heading) =>
			section(heading)
				.replace(/^.*\n+/, '')
				.trim(),
		/** The first JavaScript block of a section, fences included. */
		code(heading) {
			const block = /^```javascript\n.*?^```$/ms.exec(section(heading));
			if (!block) throw new Error(`No JavaScript in section "${heading}"`);
			return block[0];
		},
		/** The body with some sections replaced by the host's own. */
		withSections(replacements) {
			unused.clear();
			return Object.entries(replacements).reduce(
				(result, [heading, replacement]) =>
					replaceOnce(
						result,
						section(heading),
						`## ${heading}\n\n${replacement.trim()}\n\n`,
					),
				body,
			);
		},
	};
}
