/**
 * Checks the text of the shared skills in `skills/` against the server they
 * describe: valid skill files, working queries and a complete error reference.
 */

import { describe, expect, it, jest } from '@jest/globals';
import * as contracts from '@constellationdev/types';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import fs from 'fs';
import path from 'path';
import { ConstellationClient } from '../../../src/client/constellation-client.js';
import { CodeModeSandbox } from '../../../src/code-mode/sandbox.js';
import type { ConfigContext } from '../../../src/config/config-cache.js';
import { ErrorCode } from '../../../src/types/mcp-errors.js';

const ROOT = path.resolve('skills');
const SKILLS = fs.readdirSync(ROOT).sort();
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const FILES = fs
	.readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
	.filter((file) => file.endsWith('.md'))
	.sort();

/** Every fenced JavaScript block in the skills, labelled by file. */
const SNIPPETS = FILES.flatMap((file) =>
	[...read(file).matchAll(/^```javascript\n(.*?)^```$/gms)].map(
		(match, index): [string, string] => [`${file} #${index + 1}`, match[1]],
	),
);

const SYMBOL = {
	id: 'symbol-1',
	name: 'TargetSymbol',
	kind: 'function',
	filePath: 'src/path/to/file.ts',
	line: 1,
};

/** Data for the calls whose result a snippet reads; `{}` for the others. */
const RESPONSES: Record<string, unknown> = {
	search_symbols: { symbols: [SYMBOL] },
	find_circular_dependencies: { cycles: [] },
};

/** Runs a snippet in the real sandbox and returns its result and API calls. */
async function run(code: string, responses = RESPONSES) {
	const calls: Array<{ tool: string; params: Record<string, unknown> }> = [];
	const spy = jest
		.spyOn(ConstellationClient.prototype, 'executeMcpTool')
		.mockImplementation(async (tool, params) => {
			calls.push({ tool, params: { ...(params as object) } });
			return {
				success: true,
				data: responses[tool] ?? {},
				metadata: { toolName: tool, executionTime: 1, cached: false },
			} as never;
		});
	try {
		const sandbox = new CodeModeSandbox({
			configContext: {
				config: { apiUrl: 'https://api.constellation.test' },
				projectId: 'test-project',
				branchName: 'main',
				apiKey: 'test-key',
				gitRoot: '/test/project',
			} as ConfigContext,
		});
		return { ...(await sandbox.execute(code)), calls };
	} finally {
		spy.mockRestore();
	}
}

/** The wire schema for a tool's parameters, rejecting unknown ones. */
function paramsSchema(tool: string) {
	const method = tool.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
	const schema = (contracts as Record<string, unknown>)[
		`${method}ParamsSchema`
	];
	return (schema as typeof contracts.findOrphanedCodeParamsSchema).strict();
}

describe('shared skills', () => {
	it('should all load without a warning, named after their folder', async () => {
		const catalog = await loadSkills(ROOT, { strict: true });
		expect(catalog.entries.map(({ frontmatter }) => frontmatter.name)).toEqual(
			SKILLS,
		);
		expect(SKILLS).toHaveLength(7);
	});

	it.each(SNIPPETS)('should have a working query in %s', async (_, code) => {
		const { success, error, calls } = await run(code);
		expect(error).toBeUndefined();
		expect(success).toBe(true);
		expect(calls.length).toBeGreaterThan(0);
		for (const { tool, params } of calls) {
			expect(() => paramsSchema(tool).parse(params)).not.toThrow();
		}
	});

	describe('impact query without a file path', () => {
		const [, code] = SNIPPETS.find(([label]) =>
			label.startsWith(path.join('impact-analysis', 'SKILL.md')),
		)!;
		const query = code.replace(
			/const filePath = "[^"]+"/,
			'const filePath = ""',
		);

		it('should analyze the only exact match by its ID', async () => {
			const { calls } = await run(query);
			expect(calls.map(({ tool }) => tool)).toEqual([
				'search_symbols',
				'impact_analysis',
			]);
			expect(calls[1].params).toMatchObject({ symbolId: 'symbol-1' });
		});

		it('should return the candidates when the name is ambiguous', async () => {
			const other = { ...SYMBOL, id: 'symbol-2', filePath: 'src/other.ts' };
			const { calls, result } = await run(query, {
				search_symbols: { symbols: [SYMBOL, other] },
			});
			expect(calls).toHaveLength(1);
			expect(JSON.parse(JSON.stringify(result))).toMatchObject({
				candidates: [
					{ filePath: 'src/path/to/file.ts' },
					{ filePath: 'src/other.ts' },
				],
			});
		});
	});

	it.each(FILES)('should keep %s free of host-specific text', (file) => {
		const text = read(file);
		expect(text).not.toMatch(/mcp__|[/$]constellation:|allowed-tools/);
		expect(text).not.toMatch(/\b(claude|codex|copilot|cursor|antigravity)\b/i);
	});

	it('should document exactly the error codes the server defines', () => {
		const reference = read(
			'constellation-troubleshooting/references/error-codes.md',
		);
		const listed = [...reference.matchAll(/^\| `([A-Z_]+)`/gm)].map(
			(m) => m[1],
		);
		expect(listed.sort()).toEqual(Object.values(ErrorCode).sort());
	});

	it('should mention no error code the server does not define', () => {
		const known = new Set<string>(Object.values(ErrorCode));
		const unknown = FILES.flatMap((file) =>
			[...read(file).matchAll(/`([A-Z]+(?:_[A-Z]+)+)`/g)].map((m) => m[1]),
		).filter((code) => !known.has(code) && !code.startsWith('CONSTELLATION_'));
		expect(unknown).toEqual([]);
	});
});
