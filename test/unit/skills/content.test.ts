/**
 * Checks the text of the shared skills in `skills/` against the server they
 * describe: valid skill files, working queries, result fields that exist and a
 * complete error reference. The Claude profile names many result fields of its
 * own and the Codex profile renames some, so their exports get the same check.
 */

import { describe, expect, it, jest } from '@jest/globals';
import * as contracts from '@constellationdev/types';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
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

const TROUBLESHOOTING = 'constellation-troubleshooting/SKILL.md';
const ERROR_CODES = 'constellation-troubleshooting/references/error-codes.md';

/** The fenced JavaScript blocks of a skill. */
const snippets = (text: string) =>
	[...text.matchAll(/^```javascript\n(.*?)^```$/gms)].map((match) => match[1]);

/** Every JavaScript block in the skills, labelled by file. */
const SNIPPETS = FILES.flatMap((file) =>
	snippets(read(file)).map((code, index): [string, string] => [
		`${file} #${index + 1}`,
		code,
	]),
);

/** A plugin's `SKILL.md` files, as `[label, text]`. */
function exportSkills(host: string): Array<[string, string]> {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), `${host}-skills-`));
	try {
		const script = path.resolve('scripts/export-skills.mjs');
		execFileSync(process.execPath, [script, '--host', host, '--out', out]);
		return fs
			.readdirSync(out)
			.map((name) => [
				`${host}: ${name}`,
				fs.readFileSync(path.join(out, name, 'SKILL.md'), 'utf8'),
			]);
	} finally {
		fs.rmSync(out, { recursive: true, force: true });
	}
}

const CLAUDE_SKILLS = new Map(exportSkills('claude'));
const CODEX_SKILLS = new Map(exportSkills('codex'));

const SYMBOL = {
	id: 'symbol-1',
	name: 'TargetSymbol',
	kind: 'function',
	filePath: 'src/path/to/file.ts',
	line: 1,
};

/** The parts of a wire schema's definition that `example` reads. */
interface SchemaNode {
	shape?: Record<string, SchemaNode>;
	_def: {
		typeName: string;
		type?: SchemaNode;
		innerType?: SchemaNode;
		valueType?: SchemaNode;
		values?: string[];
		value?: unknown;
	};
}

/** A value holding every field of a wire schema, optional ones included. */
function example({ shape, _def: def }: SchemaNode): unknown {
	switch (def.typeName) {
		case 'ZodObject':
			return Object.fromEntries(
				Object.entries(shape!).map(([key, field]) => [key, example(field)]),
			);
		case 'ZodArray':
			return [example(def.type!)];
		case 'ZodRecord':
			return { key: example(def.valueType!) };
		case 'ZodOptional':
		case 'ZodNullable':
			return example(def.innerType!);
		case 'ZodEnum':
			return def.values![0];
		case 'ZodAny':
		case 'ZodString':
			return 'text';
		case 'ZodLiteral':
			return def.value;
		case 'ZodNumber':
			return 1;
		case 'ZodBoolean':
			return true;
		default:
			throw new Error(`No example for a ${def.typeName}`);
	}
}

/** `ParamsSchema` or `ResultSchema` of an API tool. */
function wireSchema(tool: string, suffix: string): unknown {
	const method = tool.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
	const schema = (contracts as Record<string, unknown>)[method + suffix];
	if (!schema) throw new Error(`No ${suffix} for ${tool}`);
	return schema;
}

/** What the API answers: every field in the result schema of the tool. */
function response(tool: string) {
	const data = example(wireSchema(tool, 'ResultSchema') as SchemaNode);
	// Core pages the dependents, but the wire schema doesn't declare it
	return tool === 'get_dependents'
		? { ...(data as object), pagination: { total: 1, hasMore: true } }
		: data;
}

type Params = Record<string, unknown>;

/**
 * Runs a snippet in the real sandbox and returns its result and API calls.
 * `responses` replaces the answers of some tools; a function gets the parameters.
 */
async function run(code: string, responses: Record<string, unknown> = {}) {
	const calls: Array<{ tool: string; params: Params }> = [];
	const spy = jest
		.spyOn(ConstellationClient.prototype, 'executeMcpTool')
		.mockImplementation(async (tool, params) => {
			calls.push({ tool, params: { ...(params as object) } });
			const own = responses[tool];
			return {
				success: true,
				data: typeof own === 'function' ? own(params) : (own ?? response(tool)),
				metadata: {
					toolName: tool,
					executionTime: 1,
					cached: false,
					lastIndexedAt: '2026-01-01T00:00:00.000Z',
					partialIndex: { failedFileCount: 1 },
				},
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
			// The limit applies to the heap of the whole process, so the default
			// would stop snippets depending on what else this Jest worker has loaded
			memoryLimit: 4096,
		});
		return { ...(await sandbox.execute(code)), calls };
	} finally {
		spy.mockRestore();
	}
}

/** The wire schema for a tool's parameters, rejecting unknown ones. */
function paramsSchema(tool: string) {
	const schema = wireSchema(tool, 'ParamsSchema');
	return (schema as typeof contracts.findOrphanedCodeParamsSchema).strict();
}

/** Names in the skills that look like a result field but are something else. */
const OTHER_NAMES = new Set([
	...['result', 'asOfCommit', 'true', 'false'], // the tool's response
	...['cwd', 'offset', 'limit', 'depth', 'timeout'], // parameters
	...['apiUrl', 'projectId', 'languages', 'constellation.json'], // project configuration
	'env', // MCP configuration
	...['class', 'function', 'interface', 'type'], // symbol kinds
	...['constant', 'variable'],
	...['low', 'medium', 'high', 'critical'], // risk levels
	'IMPORTS', // relationship type
	...['const', 'constellation', 'impactGate'], // CLI and plugin
	...['api', 'await'], // code
	'index', // file name
	...['tsconfig.json', 'baseUrl'], // TypeScript configuration
]);

/** The fields outside `result` that the skills may name. */
const RESPONSE_PATHS = new Set([
	...['error.code', 'error.message', 'error.guidance'],
	...['error.context.candidates', 'resultContext.reason'],
	// The structured part of a failed call
	...['error', 'errorDetails', 'errorDetails.code', 'errorDetails.message'],
	...['errorDetails.guidance', 'errorDetails.context.candidates'],
]);

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null;

/** Whether `field`, such as `summary.totalUsages`, exists directly in `value`. */
const hasPath = (value: unknown, field: string) =>
	field
		.split('.')
		.reduce<unknown>(
			(parent, key) => (isObject(parent) ? parent[key] : undefined),
			value,
		) !== undefined;

/** Whether `field` exists in `value` or in anything nested in it. */
const hasField = (value: unknown, field: string): boolean =>
	hasPath(value, field) ||
	(isObject(value) &&
		Object.values(value).some((child) => hasField(child, field)));

/**
 * The result fields a skill names that none of its own queries returns. Dotted
 * names are paths from the top of a result; a single name may be nested, as in
 * "`severity` of each entry". `<name>` placeholders in report layouts count too.
 */
async function unknownFields(text: string) {
	const results: unknown[] = [];
	for (const code of snippets(text)) {
		const nameOnly = code.replace(/(const filePath = )"[^"]*"/, '$1""');
		for (const variant of new Set([code, nameOnly])) {
			const { error, result } = await run(variant);
			expect(error).toBeUndefined();
			results.push(JSON.parse(JSON.stringify(result)));
		}
	}

	const prose = text.replace(/^\s*```.*?^\s*```$/gms, '');
	const isOther = (name: string) =>
		OTHER_NAMES.has(name) || RESPONSE_PATHS.has(name);
	const named = [...prose.matchAll(/`([a-z](?:[a-z0-9.]|\[\d*\])*)`/gi)]
		.map(([, name]) =>
			name
				.replace(/^result\./, '')
				.replace(/\[\d*\]$/, '')
				.replace(/\[\d*\]/g, '.0'),
		)
		.filter((name) => !isOther(name))
		.filter((name) => {
			const exists = name.includes('.') ? hasPath : hasField;
			return !results.some((result) => exists(result, name));
		});
	const placeholders = [...text.matchAll(/<([a-z]+[A-Z.][\w.]*)>/g)]
		.map(([, name]) => name)
		.filter((name) => !isOther(name))
		.filter((name) => !results.some((result) => hasField(result, name)));
	return [...new Set([...named, ...placeholders])];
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

	it.each([
		...FILES.map((file): [string, string] => [file, read(file)]),
		...CLAUDE_SKILLS,
		...CODEX_SKILLS,
	])('should name only result fields that exist in %s', async (label, text) => {
		// Its table also has a row for the quick check, which it doesn't run
		const allowed = label === 'codex: diagnose' ? ['pong'] : [];
		expect(await unknownFields(text)).toEqual(allowed);
	});

	it.each([
		['dead-code/SKILL.md', 'summary.totalUsages', 'summary.usageTotal'],
		['dead-code/SKILL.md', 'orphanedSymbols', 'orphans'],
		['dead-code/SKILL.md', 'error.guidance', 'error.hints'],
		['dead-code/SKILL.md', 'resultContext.reason', 'resultContext.cause'],
		[TROUBLESHOOTING, 'error.guidance[0]', 'error.hints[0]'],
		[TROUBLESHOOTING, 'error.context.candidates', 'error.candidates'],
		[ERROR_CODES, 'error.message', 'error.text'],
		[ERROR_CODES, 'resultContext.reason', 'resultContext.cause'],
	])('should notice in %s that %s became %s', async (file, from, to) => {
		const text = read(file);
		expect(text).toContain(`\`${from}\``);
		expect(
			await unknownFields(text.replaceAll(`\`${from}\``, `\`${to}\``)),
		).toEqual([to.replace('[0]', '')]);
	});

	it('should notice a query that reads a field that does not exist', async () => {
		const text = read('dependency-analysis/SKILL.md');
		expect(text).toContain('return { dependencies, cycles };');
		expect(
			await unknownFields(
				text.replace(
					'return { dependencies, cycles };',
					'return { dependencies, cycles: circular.loops };',
				),
			),
		).toContain('cycles');
	});

	describe.each([
		['dependency-analysis/SKILL.md', read('dependency-analysis/SKILL.md')],
		['claude: deps', CLAUDE_SKILLS.get('claude: deps')!],
		['codex: deps', CODEX_SKILLS.get('codex: deps')!],
	])('cycle search in %s', (_, text) => {
		const [query] = snippets(text);
		const CYCLE = { files: ['a.ts', 'b.ts', 'a.ts'], length: 2 };
		/** Runs the query on a project where only some lengths find the cycle. */
		const search = async (...found: number[]) => {
			const { calls, error, result } = await run(query, {
				find_circular_dependencies: ({ maxCycleLength }: Params) => ({
					cycles: found.includes(maxCycleLength as number) ? [CYCLE] : [],
				}),
			});
			expect(error).toBeUndefined();
			return {
				lengths: calls
					.filter(({ tool }) => tool === 'find_circular_dependencies')
					.map(({ params }) => params.maxCycleLength),
				cycles: (result as { cycles: unknown[] }).cycles,
			};
		};

		it('should search for shorter cycles when it finds none', async () => {
			const { lengths, cycles } = await search(3);
			expect(lengths).toEqual([6, 3]);
			expect(JSON.parse(JSON.stringify(cycles))).toEqual([CYCLE]);
		});

		it('should search once when it finds a cycle', async () => {
			const { lengths, cycles } = await search(6);
			expect(lengths).toEqual([6]);
			expect(cycles).toHaveLength(1);
		});

		it('should return an empty list when both searches find none', async () => {
			const { lengths, cycles } = await search();
			expect(lengths).toEqual([6, 3]);
			expect(cycles).toHaveLength(0);
		});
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
			const { calls, error } = await run(query, {
				search_symbols: { symbols: [SYMBOL] },
			});
			expect(error).toBeUndefined();
			expect(calls.map(({ tool }) => tool)).toEqual([
				'search_symbols',
				'impact_analysis',
			]);
			expect(calls[1].params).toMatchObject({ symbolId: 'symbol-1' });
		});

		it('should return the candidates when the name is ambiguous', async () => {
			const other = { ...SYMBOL, id: 'symbol-2', filePath: 'src/other.ts' };
			const { calls, error, result } = await run(query, {
				search_symbols: { symbols: [SYMBOL, other] },
			});
			expect(error).toBeUndefined();
			expect(calls).toHaveLength(1);
			expect(JSON.parse(JSON.stringify(result))).toMatchObject({
				candidates: [
					{ id: 'symbol-1', filePath: 'src/path/to/file.ts' },
					{ id: 'symbol-2', filePath: 'src/other.ts' },
				],
			});
		});
	});

	it.each([
		['impact-analysis/SKILL.md', read('impact-analysis/SKILL.md')],
		...['impact', 'impact-analysis'].map((name): [string, string] => [
			`claude: ${name}`,
			CLAUDE_SKILLS.get(`claude: ${name}`)!,
		]),
	])(
		'should give a risk level without breakingChangeRisk in %s',
		async (_, text) => {
			// Core leaves the field out for a symbol that isn't exported
			const { breakingChangeRisk, ...analysis } = response(
				'impact_analysis',
			) as Record<string, unknown>;
			expect(breakingChangeRisk).toBeDefined();
			const { error, result } = await run(snippets(text)[0], {
				impact_analysis: {
					...analysis,
					symbol: { ...SYMBOL, isExported: false },
				},
			});
			expect(error).toBeUndefined();
			expect(hasPath(result, 'symbol')).toBe(true);
			expect(hasPath(result, 'breakingChangeRisk')).toBe(false);

			const [, list, field] =
				/`breakingChangeRisk` is missing when the symbol isn't exported\. Then count the `(\w+)` whose `(\w+)` isn't `IMPORTS`/.exec(
					text,
				)!;
			expect(hasPath(result, `${list}.0.${field}`)).toBe(true);
		},
	);

	describe('unused exports query', () => {
		const SHARED = snippets(read('dead-code/SKILL.md'))[0];
		const CLAUDE = snippets(CLAUDE_SKILLS.get('claude: unused')!)[0];
		const withKind = (kind: string) =>
			SHARED.replace('const kind = "";', `const kind = "${kind}";`);
		const withArguments = (args: string) =>
			CLAUDE.replace('$ARGUMENTS', () => args);

		it.each([
			['no kind', withKind(''), undefined],
			['a kind', withKind('class'), ['class']],
			['variable', withKind('variable'), ['variable', 'constant']],
			['no argument in claude', withArguments(''), undefined],
			['constant in claude', withArguments('constant'), ['constant']],
			[
				'variable in claude',
				withArguments('variable'),
				['variable', 'constant'],
			],
			[
				'--kind variable in claude',
				withArguments('--kind variable'),
				['variable', 'constant'],
			],
		])('should search the right kinds for %s', async (_, code, kinds) => {
			const { calls, error } = await run(code);
			expect(error).toBeUndefined();
			expect(calls).toHaveLength(1);
			expect(calls[0].params.filterByKind).toEqual(kinds);
		});
	});

	it.each(['dead-code/SKILL.md', 'impact-analysis/SKILL.md'])(
		'should confirm a deletion by ID in %s',
		async (file) => {
			const checks = snippets(read(file)).filter((code) =>
				code.includes('traceSymbolUsage'),
			);
			expect(checks.length).toBeGreaterThan(0);
			for (const code of checks) {
				const { calls } = await run(code);
				// A name and a file can match several symbols
				expect(calls[0].params.symbolId).toBe('symbol-id');
				expect(calls[0].params).not.toHaveProperty('symbolName');
			}
		},
	);

	it('should include tests and generated files in every impact analysis', async () => {
		for (const [, code] of SNIPPETS) {
			const { calls } = await run(code);
			for (const { tool, params } of calls) {
				if (tool !== 'impact_analysis') continue;
				expect(params).toMatchObject({
					excludeTests: false,
					excludeGenerated: false,
				});
			}
		}
	});

	it.each(FILES)('should keep %s free of host-specific text', (file) => {
		const text = read(file);
		expect(text).not.toMatch(/mcp__|[/$]constellation:|allowed-tools/);
		expect(text).not.toMatch(/\b(claude|codex|copilot|cursor|antigravity)\b/i);
	});

	it('should document exactly the error codes the server defines', () => {
		const reference = read(ERROR_CODES);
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
