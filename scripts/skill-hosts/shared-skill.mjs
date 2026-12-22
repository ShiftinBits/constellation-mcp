/**
 * Helpers for building a host's skill from a shared one. Each throws when the
 * shared text no longer has what a profile relies on, so an edit to a shared
 * skill can't silently drop part of an export.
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

/** Splits a `SKILL.md` into frontmatter, body and `##` sections. */
export function parseSkill(text) {
	const match = /^---\n(.*?)\n---\n(.*)$/s.exec(text);
	if (!match) throw new Error('SKILL.md has no frontmatter');
	const [, frontmatter, body] = match;

	const sections = new Map(
		body
			.split(/^(?=## )/m)
			.slice(1)
			.map((section) => [/^## (.*)$/m.exec(section)[1], section]),
	);
	const section = (heading) => {
		if (!sections.has(heading)) throw new Error(`No section "${heading}"`);
		return sections.get(heading);
	};

	return {
		frontmatter,
		body,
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
