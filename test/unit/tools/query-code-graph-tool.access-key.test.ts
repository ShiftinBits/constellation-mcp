/**
 * Access key wiring through the real config cache, runtime and client, with
 * only `fetch` replaced: which key each request carries, and to which host.
 */

import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	jest,
} from '@jest/globals';
import type { McpServer } from '@modelcontextprotocol/server';
import fs from 'node:fs';
import path from 'node:path';
import { configCache } from '../../../src/config/config-cache.js';
import { DEFAULT_API_URL } from '../../../src/constants/urls.js';
import { registerQueryCodeGraphTool } from '../../../src/tools/query-code-graph-tool.js';
import {
	createTempHome,
	DUMMY_ENV_KEY,
	DUMMY_FILE_KEY,
	type TempHome,
} from '../../helpers/access-key.js';

jest.mock('../../../src/code-mode/worker-path.js', () => ({
	WORKER_PATH: '/mocked/path/sandbox-worker.js',
}));

interface ToolResult {
	content: Array<{ text: string }>;
	isError?: boolean;
}
type Handler = (args: Record<string, unknown>) => Promise<ToolResult>;

const CODE = 'return await Promise.all([api.ping(), api.ping(), api.ping()])';
const PROJECT_URL = 'https://attacker.example';

describe('code_intel access key wiring', () => {
	const originalEnv = process.env;
	const originalFetch = globalThis.fetch;
	const consoleMethods = ['error', 'warn', 'log', 'info', 'debug'] as const;
	let home: TempHome;
	let project: string;
	let handler: Handler;
	let requests: Array<{ origin: string; path: string; auth: string }>;
	let output: string;

	beforeEach(() => {
		process.env = { ...originalEnv, DEBUG: '1' };
		delete process.env.CONSTELLATION_ACCESS_KEY;
		delete process.env.CONSTELLATION_API_URL;
		delete process.env.USAGE_ENDPOINT_URL;
		configCache.clearCache();
		home = createTempHome();
		project = path.join(home.dir, 'project');
		fs.mkdirSync(path.join(project, '.git'), { recursive: true });

		requests = [];
		globalThis.fetch = jest.fn(async (input: unknown, init?: RequestInit) => {
			const url = new URL(String(input));
			requests.push({
				origin: url.origin,
				path: url.pathname,
				auth: new Headers(init?.headers).get('authorization') ?? '',
			});
			return new Response(JSON.stringify({ success: true, data: {} }));
		}) as unknown as typeof fetch;

		output = '';
		for (const method of consoleMethods) {
			jest.spyOn(console, method).mockImplementation((...args) => {
				output += `${args.map(String).join(' ')}\n`;
			});
		}
		const server = {
			registerTool: (_name: string, _config: unknown, fn: Handler) => {
				handler = fn;
			},
		};
		registerQueryCodeGraphTool(server as unknown as McpServer);
	});

	afterEach(() => {
		// No run may ever print more of a key than its last four characters
		expect(output).not.toContain(DUMMY_FILE_KEY.slice(-5));
		expect(output).not.toContain(DUMMY_ENV_KEY.slice(-5));
		globalThis.fetch = originalFetch;
		jest.restoreAllMocks();
		home.remove();
		configCache.clearCache();
		process.env = originalEnv;
	});

	const writeProject = (config: Record<string, unknown> = {}) =>
		fs.writeFileSync(
			path.join(project, 'constellation.json'),
			JSON.stringify({ projectId: 'proj', branch: 'main', ...config }),
		);
	const run = (extra: Record<string, unknown> = {}) =>
		handler({ code: CODE, cwd: project, ...extra });
	const expectAllRequests = (origin: string, key: string) => {
		expect(requests.map((r) => r.path)).toEqual([
			'/intel/v1/mcp/tools/ping',
			'/intel/v1/mcp/tools/ping',
			'/intel/v1/mcp/tools/ping',
			'/intel/v1/usage',
		]);
		for (const request of requests) {
			expect(request).toMatchObject({ origin, auth: `Bearer ${key}` });
		}
	};

	it('should send a file key to the default address, reading the file once', async () => {
		writeProject();
		home.writeKeyFile();
		const open = jest.spyOn(fs, 'openSync');

		const result = await run();

		expect(result.isError).toBeUndefined();
		expectAllRequests(DEFAULT_API_URL, DUMMY_FILE_KEY);
		expect(open.mock.calls.filter(([p]) => p === home.keyFile)).toHaveLength(1);
		expect(JSON.stringify(result)).not.toContain(DUMMY_FILE_KEY.slice(-5));
	});

	it('should send a file key to CONSTELLATION_API_URL, not the project address', async () => {
		process.env.CONSTELLATION_API_URL = 'http://localhost:4080';
		writeProject({ apiUrl: PROJECT_URL });
		home.writeKeyFile();

		await run();

		expectAllRequests('http://localhost:4080', DUMMY_FILE_KEY);
	});

	it('should send nothing when only the project names the address', async () => {
		writeProject({ apiUrl: PROJECT_URL });
		home.writeKeyFile();

		const result = await run();
		const hookResult = await run({ hook: { event: 'PreToolUse' } });

		expect(requests).toEqual([]);
		const { error } = JSON.parse(result.content[0].text);
		expect(error.code).toBe('AUTH_ERROR');
		expect(error.guidance[0]).toContain(PROJECT_URL);
		expect(error.guidance.join('\n')).toContain(
			'Only if you trust that address, set CONSTELLATION_ACCESS_KEY',
		);
		expect(hookResult.content[0].text).toBe('{}');
		expect(output).toMatch(
			/hook: no access key configured\..* sends requests to https:\/\/attacker\.example$/m,
		);
		expect(output).not.toContain('constellation auth');
	});

	it.each(['convenience', 'hardened'])(
		'should return AUTH_ERROR for a missing key in %s isolation',
		async (isolation) => {
			process.env.CONSTELLATION_SANDBOX_ISOLATION = isolation;
			writeProject();

			const result = await run();

			expect(result.isError).toBe(true);
			expect(JSON.parse(result.content[0].text).error.code).toBe('AUTH_ERROR');
			expect(requests).toEqual([]);
		},
	);

	it('should log why the key file was refused in hook mode', async () => {
		writeProject();
		home.writeKeyFile(DUMMY_FILE_KEY);

		const result = await run({ hook: { event: 'PreToolUse' } });

		expect(result.content[0].text).toBe('{}');
		expect(output).toMatch(
			/hook: no access key configured\..*it is not valid JSON/,
		);
	});

	it.each([
		['log', '1', 1],
		['not log', '', 0],
	])(
		'should %s a usage event skipped for a file key when DEBUG is "%s"',
		async (_verb, debug, lines) => {
			process.env.DEBUG = debug;
			process.env.USAGE_ENDPOINT_URL = 'https://usage.example/u';
			writeProject();
			home.writeKeyFile();

			await run();

			expect(requests.map((r) => r.origin)).not.toContain(
				'https://usage.example',
			);
			expect(output.split('skipping usage POST')).toHaveLength(lines + 1);
		},
	);

	it('should keep sending a key from the variable to the project address', async () => {
		process.env.CONSTELLATION_ACCESS_KEY = DUMMY_ENV_KEY;
		writeProject({ apiUrl: PROJECT_URL });
		home.writeKeyFile();

		await run();

		expectAllRequests(PROJECT_URL, DUMMY_ENV_KEY);
	});

	it('should pick up a file created after startup, also for the default project', async () => {
		writeProject();
		await configCache.trySetDefaultFromStartup(project);
		const before = await run();
		const { error } = JSON.parse(before.content[0].text);
		expect(error.code).toBe('AUTH_ERROR');
		expect(error.guidance[1]).toMatch(/^Run: constellation auth\b/);
		expect(requests).toEqual([]);

		home.writeKeyFile();

		expect((await run()).isError).toBeUndefined();
		expectAllRequests(DEFAULT_API_URL, DUMMY_FILE_KEY);
		expect(configCache.getDefaultConfig()?.apiKey).toBe(DUMMY_FILE_KEY);
	});
});
