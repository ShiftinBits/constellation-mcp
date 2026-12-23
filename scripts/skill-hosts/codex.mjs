/** Codex plugin: short names, `$constellation:<name>` references, UI metadata. */

import {
	renameRestarts,
	renameSkillReferences,
	replaceOnce,
} from './shared-skill.mjs';

const REFERENCES = {
	'architecture-overview': '`$constellation:architecture`',
	'constellation-get-started': '`$constellation:get-started`',
	'constellation-status': '`$constellation:diagnose`',
	'constellation-troubleshooting': '`$constellation:troubleshooting`',
	'dead-code': '`$constellation:unused`',
	'dependency-analysis': '`$constellation:deps`',
	'impact-analysis': '`$constellation:impact`',
};

/** Names the command that reopens a conversation in the terminal app. */
const nameResume = (text) =>
	replaceOnce(
		text,
		'continues this conversation,',
		'continues this conversation (in a terminal: `codex resume` in the same folder),',
	);

/**
 * Codex shows the model only the structured part of a result. The fields of an
 * error are in `errorDetails` there, and `error` is just the message. Fails when
 * the shared text no longer describes the two parts in a way this can rewrite.
 */
function useErrorDetails(markdown) {
	const result = markdown
		.replace(
			/^Some apps show only the structured part of a failed call\. .*\n\n/gm,
			'',
		)
		.replace(
			/^( +)error: \{$/gm,
			'$1error: string; // the same as errorDetails.message\n$1errorDetails: {',
		)
		.replace(/^ +formattedMessage: string;\n/gm, '')
		.replace(/\berror\.(?=[a-z])/g, 'errorDetails.');
	if (/structured part|formattedMessage/.test(result)) {
		throw new Error('Cannot rewrite the shape of an error for Codex');
	}
	return result;
}

const frontmatter = (name, description) =>
	`name: ${name}\ndescription: ${JSON.stringify(description)}`;

/** `agents/openai.yaml`; `implicit` sets whether Codex may pick the skill itself. */
function openaiYaml({ title, summary, prompt, implicit }) {
	const policy =
		implicit === undefined
			? ''
			: `policy:\n  allow_implicit_invocation: ${implicit}\n`;
	return `interface:
  display_name: "${title}"
  short_description: "${summary}"
  default_prompt: "${prompt}"
${policy}dependencies:
  tools:
    - type: "mcp"
      value: "constellation"
      description: "Constellation code intelligence MCP server"
      transport: "stdio"
`;
}

const skill = (name, { from, description, body, omits, ...ui }) => [
	name,
	{
		from,
		body,
		omits,
		frontmatter: frontmatter(name, description),
		files: { 'agents/openai.yaml': openaiYaml(ui) },
	},
];

export default {
	skills: Object.fromEntries([
		skill('architecture', {
			from: 'architecture-overview',
			description:
				'Use to explain codebase structure, module layout, languages, and dependency hotspots, or to orient in an unfamiliar project. Not for literal string, config, or log search.',
			title: 'Constellation Architecture',
			summary: 'Explain codebase structure and hotspots',
			prompt: 'Give me an architecture overview of this codebase.',
		}),
		skill('deps', {
			from: 'dependency-analysis',
			description:
				'Use to find what a file imports or what depends on a file or module, including circular dependencies. Pass --reverse for dependents. Not for literal string, config, or log search.',
			body: ({ body }) =>
				replaceOnce(
					body,
					'When the user asks the reverse question,',
					'When the user passes `--reverse` or `-r`, or asks the reverse question,',
				),
			title: 'Constellation Deps',
			summary: 'Map what a file imports or what depends on it',
			prompt: 'Show what this file imports and what depends on it.',
		}),
		skill('diagnose', {
			from: 'constellation-status',
			description:
				'Use only when the user explicitly invokes $constellation:diagnose. Runs a quick health check of Constellation connectivity, authentication, and indexing. Not for code search or analysis.',
			body: ({ content, section }) =>
				`# Constellation Diagnose\n\n${content('Full check')}\n\n${section('Report')}`,
			omits: ['Quick check'],
			title: 'Constellation Diagnose',
			summary: 'Quick health check for connectivity and auth',
			prompt:
				'Run a Constellation health check covering MCP, authentication, and indexing.',
			implicit: false,
		}),
		skill('get-started', {
			from: 'constellation-get-started',
			description:
				'Use to set up Constellation, or when the access key is missing, the project is not indexed, or constellation.json is missing. Walks through installing the CLI, authenticating, initializing, indexing, and verifying. Not for code search or analysis.',
			body: ({ body }) =>
				replaceOnce(
					replaceOnce(
						nameResume(body),
						'7. Check the setup',
						'7. Open `/hooks` and trust the Constellation hooks.\n8. Check the setup',
					),
					'or fully quit and reopen a desktop app.',
					'or fully quit and reopen a desktop app such as ChatGPT.',
				),
			title: 'Constellation Get Started',
			summary: 'Set up Constellation: access key, project config, and indexing',
			prompt: 'Help me set up Constellation for this project.',
			implicit: true,
		}),
		skill('impact', {
			from: 'impact-analysis',
			description:
				'Use before refactoring, renaming, deleting, or moving a shared function, class, or type, and for "what breaks if I change X" or blast-radius questions. Reports risk level, affected files, and test exposure. Not for literal string, config, or log search.',
			title: 'Constellation Impact',
			summary: 'Blast radius analysis before changing a symbol',
			prompt:
				'What breaks if I change this symbol? Analyze its impact before I modify it.',
		}),
		skill('status', {
			from: 'constellation-status',
			description:
				'Use only when the user explicitly invokes $constellation:status. Checks Constellation API connectivity and project indexing status. Not for code search or analysis.',
			title: 'Constellation Status',
			summary: 'Check API connectivity and project indexing status',
			prompt:
				'Check Constellation connectivity and indexing status for this project.',
			implicit: false,
		}),
		skill('troubleshooting', {
			from: 'constellation-troubleshooting',
			description:
				'Use when the user reports Constellation errors, MCP server failures, indexing problems, authentication issues, or error codes (AUTH_ERROR, PROJECT_NOT_INDEXED, API_UNREACHABLE, SYMBOL_NOT_FOUND), or invokes $constellation:troubleshooting. Not for general code bugs.',
			body: ({ body }) => nameResume(body),
			title: 'Constellation Troubleshooting',
			summary: 'Diagnose Constellation errors and setup failures',
			prompt: 'Help me troubleshoot a Constellation error or indexing problem.',
		}),
		skill('unused', {
			from: 'dead-code',
			description:
				'Use to find dead code, unused or orphaned exports, and unreferenced functions, classes, types, or variables before cleanup. Not for literal string, config, or log search.',
			title: 'Constellation Unused',
			summary: 'Find dead code and orphaned exports',
			prompt: 'Find unused exports and dead code in this project.',
		}),
	]),

	transform: (markdown) =>
		useErrorDetails(
			renameRestarts(renameSkillReferences(markdown, REFERENCES), 'Codex'),
		).replaceAll('`code_intel`', '`mcp__constellation__code_intel`'),
};
