/**
 * Protocol-level tests for buildServer(), driven over an in-memory transport
 * with raw JSON-RPC so the assertions see exactly what a client receives.
 */

import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	jest,
} from '@jest/globals';
import {
	InMemoryTransport,
	type JSONRPCMessage,
} from '@modelcontextprotocol/server';
import {
	serveStdio,
	type StdioServerHandle,
} from '@modelcontextprotocol/server/stdio';
import { Ajv } from '@modelcontextprotocol/server/validators/ajv';
import path from 'path';
import {
	AuthenticationError,
	ConstellationClient,
	NotFoundError,
} from '../../src/client/constellation-client.js';
import { CodeModeRuntime } from '../../src/code-mode/runtime.js';
import {
	configCache,
	ConfigCacheError,
	type ConfigContext,
} from '../../src/config/config-cache.js';
import type { ConstellationConfig } from '../../src/config/config.js';
import { DEFAULT_API_URL } from '../../src/constants/urls.js';
import { buildServer } from '../../src/server.js';
import { loadSkillCatalog } from '../../src/skills.js';
import { METHOD_SUMMARIES } from '../../src/types/method-summaries.js';
import { createTempHome, type TempHome } from '../helpers/access-key.js';

// Mock worker-path to avoid import.meta.url (not supported in ts-jest CJS mode)
jest.mock('../../src/code-mode/worker-path.js', () => ({
	WORKER_PATH: '/mocked/path/sandbox-worker.js',
}));

interface RpcResponse {
	id: number;
	result?: Record<string, unknown>;
	error?: { code: number; message: string; data?: { uri?: string } };
}

const SERVER_OPTIONS = { version: '0.0.0-test' };

const MODERN_META = {
	'io.modelcontextprotocol/protocolVersion': '2026-07-28',
	'io.modelcontextprotocol/clientInfo': { name: 'server-test', version: '0' },
	'io.modelcontextprotocol/clientCapabilities': {},
};

/** Minimal raw JSON-RPC client over the client half of a linked pair. */
function createClient(transport: InMemoryTransport) {
	const pending = new Map<number, (r: RpcResponse) => void>();
	let nextId = 1;
	transport.onmessage = (message: JSONRPCMessage) => {
		const response = message as unknown as RpcResponse;
		pending.get(response.id)?.(response);
		pending.delete(response.id);
	};
	return {
		request(method: string, params: Record<string, unknown> = {}) {
			const id = nextId++;
			return new Promise<RpcResponse>((resolve) => {
				pending.set(id, resolve);
				void transport.send({ jsonrpc: '2.0', id, method, params });
			});
		},
		notify(method: string) {
			return transport.send({ jsonrpc: '2.0', method });
		},
	};
}

const names = (items: unknown, key: string) =>
	(items as Record<string, string>[]).map((item) => item[key]);

interface AdvertisedTool {
	inputSchema: { properties: Record<string, unknown>; required?: string[] };
	outputSchema: { type?: string; anyOf?: unknown[] };
}

/** The single advertised tool from a tools/list response. */
const codeIntelTool = (res: RpcResponse) =>
	(res.result?.tools as AdvertisedTool[])[0];

/** A hook-mode call that is quiet before any config or network access. */
const QUIET_HOOK_CALL = {
	name: 'code_intel',
	arguments: {
		code: 'return null',
		cwd: '/not/a/project',
		hook: { event: 'NotAHookEvent', input: {} },
	},
};

/** Hook calls with a malformed field; the unindexed cwd keeps them quiet. */
const MALFORMED_HOOK_CALLS: Array<[string, Record<string, unknown>]> = [
	['sessionId', { event: 'PostToolUse', input: {}, sessionId: 5 }],
	['settings', { event: 'PostToolUse', input: {}, settings: 'x' }],
];

const malformedHookCall = (hook: Record<string, unknown>) => ({
	...QUIET_HOOK_CALL,
	arguments: { ...QUIET_HOOK_CALL.arguments, hook },
});

const HOOK_OUTPUT = {
	hookSpecificOutput: {
		hookEventName: 'PostToolUse',
		additionalContext: '3 dependents',
	},
	systemMessage: 'Impact checked',
};

const CONFIG_CONTEXT = {
	config: { apiUrl: 'https://api.constellation.test' } as ConstellationConfig,
	projectId: 'test-project',
	branchName: 'test-branch',
	apiKey: 'test-key',
	configLoaded: true,
	gitRoot: '/test/project',
} as ConfigContext;

/**
 * Stub config resolution and execution so a hook call yields
 * {@link HOOK_OUTPUT} with no filesystem or network access. Returns a
 * function that restores both.
 */
function stubHookExecution(): () => void {
	const spies = [
		jest
			.spyOn(configCache, 'getConfigForPath')
			.mockResolvedValue(CONFIG_CONTEXT),
		jest.spyOn(CodeModeRuntime.prototype, 'execute').mockResolvedValue({
			success: true,
			result: { context: '3 dependents', message: 'Impact checked' },
		}),
	];
	return () => spies.forEach((spy) => spy.mockRestore());
}

const HOOK_CALL = {
	name: 'code_intel',
	arguments: {
		code: 'return null',
		cwd: '/test/project',
		hook: { event: 'PostToolUse', input: {} },
	},
};

describe('buildServer', () => {
	describe('legacy era (initialize)', () => {
		let transport: InMemoryTransport;
		let client: ReturnType<typeof createClient>;

		beforeEach(async () => {
			const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
			transport = clientSide;
			client = createClient(clientSide);
			await clientSide.start();
			await buildServer(SERVER_OPTIONS).connect(serverSide);

			const init = await client.request('initialize', {
				protocolVersion: '2025-11-25',
				capabilities: {},
				clientInfo: { name: 'server-test', version: '0.0.0' },
			});
			expect(init.error).toBeUndefined();
			await client.notify('notifications/initialized');
		});

		afterEach(async () => {
			await transport.close();
		});

		it('should list only the code_intel tool on tools/list', async () => {
			const res = await client.request('tools/list');
			expect(names(res.result?.tools, 'name')).toEqual(['code_intel']);
		});

		it('should advertise tool schemas without a $schema dialect', async () => {
			const res = await client.request('tools/list');
			const [tool] = res.result?.tools as Record<string, object>[];
			expect(tool.inputSchema).not.toHaveProperty('$schema');
			expect(tool.outputSchema).not.toHaveProperty('$schema');
		});

		it('should advertise the output union with an object root', async () => {
			const res = await client.request('tools/list');
			const { outputSchema } = codeIntelTool(res);
			expect(outputSchema.type).toBe('object');
			expect(outputSchema.anyOf).toHaveLength(2);
			expect(outputSchema).not.toHaveProperty('$schema');
		});

		it('should expose the optional hook input', async () => {
			const res = await client.request('tools/list');
			const { inputSchema } = codeIntelTool(res);
			expect(inputSchema.properties).toHaveProperty('hook');
			expect(inputSchema.required).not.toContain('hook');
		});

		it('should return an unwrapped empty hook output without isError', async () => {
			const res = await client.request('tools/call', QUIET_HOOK_CALL);
			expect(res.error).toBeUndefined();
			expect(res.result?.structuredContent).toEqual({});
			expect(res.result?.isError).toBeFalsy();
			expect(res.result?.content).toEqual([{ type: 'text', text: '{}' }]);
		});

		it('should accept a hook call that omits input', async () => {
			const { hook } = QUIET_HOOK_CALL.arguments;
			const res = await client.request('tools/call', {
				...QUIET_HOOK_CALL,
				arguments: {
					...QUIET_HOOK_CALL.arguments,
					hook: { event: hook.event },
				},
			});
			expect(res.result?.structuredContent).toEqual({});
			expect(res.result?.isError).toBeFalsy();
		});

		it.each(MALFORMED_HOOK_CALLS)(
			'should return a quiet hook output for a malformed %s',
			async (_field, hook) => {
				const res = await client.request('tools/call', malformedHookCall(hook));
				expect(res.error).toBeUndefined();
				expect(res.result?.structuredContent).toEqual({});
				expect(res.result?.isError).toBeFalsy();
			},
		);

		it('should return a non-empty hook output unwrapped in structuredContent', async () => {
			const restore = stubHookExecution();
			try {
				const res = await client.request('tools/call', HOOK_CALL);
				expect(res.error).toBeUndefined();
				expect(res.result?.structuredContent).toEqual(HOOK_OUTPUT);
				expect(res.result?.isError).toBeFalsy();
				const [item] = res.result?.content as { text: string }[];
				expect(item.text).toBe(JSON.stringify(res.result?.structuredContent));
			} finally {
				restore();
			}
		});

		describe('failed calls', () => {
			let getConfig: jest.SpiedFunction<typeof configCache.getConfigForPath>;
			let home: TempHome;
			const envKey = process.env.CONSTELLATION_ACCESS_KEY;

			beforeEach(() => {
				// Error guidance describes the key of whoever runs the tests otherwise
				home = createTempHome();
				delete process.env.CONSTELLATION_ACCESS_KEY;
				getConfig = jest
					.spyOn(configCache, 'getConfigForPath')
					.mockResolvedValue(CONFIG_CONTEXT);
			});

			afterEach(() => {
				jest.restoreAllMocks();
				home.remove();
				if (envKey === undefined) delete process.env.CONSTELLATION_ACCESS_KEY;
				else process.env.CONSTELLATION_ACCESS_KEY = envKey;
			});

			const call = (code = 'return 1') =>
				client.request('tools/call', {
					name: 'code_intel',
					arguments: { code, cwd: '/test/project' },
				});

			/** Checks a value the way a client with a strict validator does. */
			const matchesOutputSchema = async (value: unknown) => {
				const tools = await client.request('tools/list');
				const validate = new Ajv({ strict: true }).compile(
					codeIntelTool(tools).outputSchema,
				);
				return validate(value);
			};

			const FAILURES: Array<
				[string, string, () => Promise<RpcResponse>, Record<string, unknown>]
			> = [
				[
					'the project is not found',
					'CWD_NOT_INDEXED',
					() => {
						getConfig.mockRejectedValue(
							new ConfigCacheError('No file', 'CWD_NOT_INDEXED', ['Set cwd'], {
								gitRoot: '/test',
								candidates: ['/test/project'],
							}),
						);
						return call();
					},
					{ context: { gitRoot: '/test', candidates: ['/test/project'] } },
				],
				[
					'the configuration is wrong',
					'NOT_CONFIGURED',
					() => {
						getConfig.mockResolvedValue({
							...CONFIG_CONTEXT,
							initializationError: 'Bad file',
						});
						return call();
					},
					{},
				],
				[
					'the code is too large',
					'VALIDATION_ERROR',
					() => call('a'.repeat(100 * 1024 + 1)),
					{ context: { maxSize: 100 * 1024 } },
				],
				[
					'the code has control characters',
					'VALIDATION_ERROR',
					() => call('return 1;\x00'),
					{ context: { reason: 'binary_chars_detected' } },
				],
				[
					'the API rejects the call',
					'AUTH_ERROR',
					() => {
						jest
							.spyOn(ConstellationClient.prototype, 'executeMcpTool')
							.mockRejectedValue(new AuthenticationError('Rejected'));
						return call('return await api.ping()');
					},
					{},
				],
				[
					'there is no access key',
					'AUTH_ERROR',
					() => {
						getConfig.mockResolvedValue({
							...CONFIG_CONTEXT,
							config: { apiUrl: DEFAULT_API_URL } as ConstellationConfig,
							apiKey: '',
						});
						return call('return await api.ping()');
					},
					{
						guidance: expect.arrayContaining([
							expect.stringContaining('[MISSING]'),
							expect.stringMatching(/^Run: constellation auth\b/),
						]),
					},
				],
				[
					'the project is unknown to the API',
					'PROJECT_NOT_INDEXED',
					() => {
						// Suggestions are left out when no access key is set
						jest
							.spyOn(configCache, 'getDefaultConfig')
							.mockReturnValue(CONFIG_CONTEXT);
						jest
							.spyOn(ConstellationClient.prototype, 'executeMcpTool')
							.mockRejectedValue(new NotFoundError('Project not found'));
						return call('return await api.ping()');
					},
					{
						docs: expect.any(String),
						suggestedCode: expect.any(String),
						alternativeApproach: {
							tool: expect.any(String),
							description: expect.any(String),
						},
					},
				],
				[
					'the code throws',
					'INTERNAL_ERROR',
					() => call('throw new Error("broken")'),
					{},
				],
				[
					'something unexpected fails',
					'EXECUTION_ERROR',
					() => {
						jest
							.spyOn(CodeModeRuntime.prototype, 'execute')
							.mockRejectedValue(new Error('broken'));
						return call();
					},
					{},
				],
			];

			it.each(FAILURES)(
				'should return the error details in structuredContent when %s',
				async (_, code, fail, fields) => {
					const { result } = await fail();
					expect(result?.isError).toBe(true);
					const [{ text }] = result?.content as { text: string }[];
					const { error } = JSON.parse(text);
					expect(error).toMatchObject({ code, context: {}, ...fields });

					expect(result?.structuredContent).toMatchObject({
						success: false,
						error: error.message,
						errorDetails: error,
					});
					expect(await matchesOutputSchema(result?.structuredContent)).toBe(
						true,
					);
				},
			);

			it('should advertise a schema that rejects fields it does not declare', async () => {
				const failed = { success: false, error: 'Broken' };
				expect(await matchesOutputSchema(failed)).toBe(true);
				expect(await matchesOutputSchema({ ...failed, details: {} })).toBe(
					false,
				);
			});

			it('should return no error details when the call succeeds', async () => {
				const { result } = await call();
				expect(result?.isError).toBeFalsy();
				expect(result?.structuredContent).toMatchObject({
					success: true,
					result: 1,
				});
				expect(result?.structuredContent).not.toHaveProperty('errorDetails');
				expect(await matchesOutputSchema(result?.structuredContent)).toBe(true);
			});
		});

		it('should list the static resources and both resource templates', async () => {
			const [resources, templates] = await Promise.all([
				client.request('resources/list'),
				client.request('resources/templates/list'),
			]);
			expect(names(resources.result?.resources, 'uri')).toEqual(
				expect.arrayContaining([
					'constellation://types/api',
					'constellation://docs/guide',
					'constellation://metrics',
				]),
			);
			expect(names(templates.result?.resourceTemplates, 'uriTemplate')).toEqual(
				expect.arrayContaining([
					'constellation://types/api/{methodName}',
					'constellation://docs/guide/{section}',
				]),
			);
		});

		it.each([
			'constellation://types/api',
			'constellation://types/api/searchSymbols',
			'constellation://docs/guide/methods',
		])('should read %s', async (uri) => {
			const res = await client.request('resources/read', { uri });
			expect(res.error).toBeUndefined();
			const [content] = res.result?.contents as { uri: string; text: string }[];
			expect(content.uri).toBe(uri);
			expect(content.text.length).toBeGreaterThan(0);
		});

		it('should serve every method summary at constellation://types/api', async () => {
			const res = await client.request('resources/read', {
				uri: 'constellation://types/api',
			});
			const [{ text }] = res.result?.contents as { text: string }[];
			for (const summary of Object.values(METHOD_SUMMARIES)) {
				expect(text).toContain(summary);
			}
		});

		it('should state the size of constellation://types/api in its description', async () => {
			const [list, read] = await Promise.all([
				client.request('resources/list'),
				client.request('resources/read', { uri: 'constellation://types/api' }),
			]);
			const resource = (
				list.result?.resources as { uri: string; description: string }[]
			).find((r) => r.uri === 'constellation://types/api');
			const [{ text }] = read.result?.contents as { text: string }[];
			expect(resource?.description).toContain(
				`~${Math.round(Buffer.byteLength(text) / 1024)}KB`,
			);
		});

		it.each([
			'constellation://types/api/notAMethod',
			'constellation://docs/guide/nope',
		])(
			'should reject %s with -32602 and data.uri when the variable is unknown',
			async (uri) => {
				const res = await client.request('resources/read', { uri });
				expect(res.result).toBeUndefined();
				expect(res.error?.code).toBe(-32602);
				expect(res.error?.data?.uri).toBe(uri);
				expect(res.error?.message).toContain('Available:');
			},
		);
	});

	describe('2026-07-28 era (serveStdio)', () => {
		let handle: StdioServerHandle;
		let client: ReturnType<typeof createClient>;

		const modernRequest = (method: string, params = {}) =>
			client.request(method, { ...params, _meta: MODERN_META });

		beforeEach(async () => {
			const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
			client = createClient(clientSide);
			await clientSide.start();
			handle = serveStdio(() => buildServer(SERVER_OPTIONS), {
				transport: serverSide,
			});
		});

		afterEach(async () => {
			await handle.close();
		});

		it('should advertise 2026-07-28 and instructions on server/discover', async () => {
			const res = await modernRequest('server/discover');
			expect(res.result?.supportedVersions).toContain('2026-07-28');
			expect(typeof res.result?.instructions).toBe('string');
		});

		it.each([
			['server/discover', {}],
			['tools/list', {}],
			['resources/list', {}],
			['resources/templates/list', {}],
			['resources/read', { uri: 'constellation://types/api' }],
			['resources/read', { uri: 'constellation://types/api/searchSymbols' }],
			['resources/read', { uri: 'constellation://docs/guide' }],
			['resources/read', { uri: 'constellation://docs/guide/methods' }],
		])('should mark %s %j as public for one hour', async (method, params) => {
			const res = await modernRequest(method, params);
			expect(res.result).toMatchObject({
				ttlMs: 3_600_000,
				cacheScope: 'public',
			});
		});

		it('should advertise the output union with an object root', async () => {
			const res = await modernRequest('tools/list');
			const { outputSchema } = codeIntelTool(res);
			expect(outputSchema.type).toBe('object');
			expect(outputSchema.anyOf).toHaveLength(2);
			expect(outputSchema).not.toHaveProperty('$schema');
		});

		it('should expose the optional hook input', async () => {
			const res = await modernRequest('tools/list');
			const { inputSchema } = codeIntelTool(res);
			expect(inputSchema.properties).toHaveProperty('hook');
			expect(inputSchema.required).not.toContain('hook');
		});

		it('should return an empty hook output without isError', async () => {
			const res = await modernRequest('tools/call', QUIET_HOOK_CALL);
			expect(res.error).toBeUndefined();
			expect(res.result?.structuredContent).toEqual({});
			expect(res.result?.isError).toBeFalsy();
			expect(res.result?.content).toEqual([{ type: 'text', text: '{}' }]);
		});

		it('should accept a hook call that omits input', async () => {
			const { hook } = QUIET_HOOK_CALL.arguments;
			const res = await modernRequest('tools/call', {
				...QUIET_HOOK_CALL,
				arguments: {
					...QUIET_HOOK_CALL.arguments,
					hook: { event: hook.event },
				},
			});
			expect(res.error).toBeUndefined();
			expect(res.result?.structuredContent).toEqual({});
			expect(res.result?.isError).toBeFalsy();
		});

		it.each(MALFORMED_HOOK_CALLS)(
			'should return a quiet hook output for a malformed %s',
			async (_field, hook) => {
				const res = await modernRequest('tools/call', malformedHookCall(hook));
				expect(res.error).toBeUndefined();
				expect(res.result?.structuredContent).toEqual({});
				expect(res.result?.isError).toBeFalsy();
			},
		);

		it('should return a non-empty hook output unwrapped in structuredContent', async () => {
			const restore = stubHookExecution();
			try {
				const res = await modernRequest('tools/call', HOOK_CALL);
				expect(res.error).toBeUndefined();
				expect(res.result?.structuredContent).toEqual(HOOK_OUTPUT);
				expect(res.result?.isError).toBeFalsy();
				const [item] = res.result?.content as { text: string }[];
				expect(item.text).toBe(JSON.stringify(res.result?.structuredContent));
			} finally {
				restore();
			}
		});

		it('should mark the metrics snapshot as private and uncached', async () => {
			const res = await modernRequest('resources/read', {
				uri: 'constellation://metrics',
			});
			expect(res.result).toMatchObject({ ttlMs: 0, cacheScope: 'private' });
		});

		it.each([
			'constellation://types/api/notAMethod',
			'constellation://docs/guide/nope',
		])('should reject %s with -32602 and data.uri', async (uri) => {
			const res = await modernRequest('resources/read', { uri });
			expect(res.error?.code).toBe(-32602);
			expect(res.error?.data?.uri).toBe(uri);
		});
	});

	describe.each(['2026-07-28', '2025-11-25'])('skills on %s', (protocol) => {
		const SKILLS = [
			'architecture-overview',
			'constellation-get-started',
			'constellation-status',
			'constellation-troubleshooting',
			'dead-code',
			'dependency-analysis',
			'impact-analysis',
		];
		const EXTENSION = 'io.modelcontextprotocol/skills';
		const modern = protocol === '2026-07-28';
		let handle: StdioServerHandle;
		let client: ReturnType<typeof createClient>;

		const request = (method: string, params = {}) =>
			client.request(method, {
				...params,
				...(modern ? { _meta: MODERN_META } : {}),
			});

		/** Connects and returns the capabilities the server advertises. */
		async function connect(serveSkills: boolean) {
			const skills = serveSkills
				? await loadSkillCatalog(path.resolve('skills'))
				: undefined;
			const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
			client = createClient(clientSide);
			await clientSide.start();
			handle = serveStdio(() => buildServer({ ...SERVER_OPTIONS, skills }), {
				transport: serverSide,
			});
			const res = modern
				? await request('server/discover')
				: await request('initialize', {
						protocolVersion: protocol,
						capabilities: {},
						clientInfo: { name: 'server-test', version: '0.0.0' },
					});
			if (!modern) await client.notify('notifications/initialized');
			return res.result?.capabilities as Record<string, unknown>;
		}

		afterEach(async () => {
			await handle.close();
		});

		it('should advertise and serve nothing about skills when off', async () => {
			expect(await connect(false)).toEqual({
				resources: { listChanged: true },
				tools: { listChanged: true },
			});
			const [list, resources, templates] = await Promise.all([
				request('skills/list'),
				request('resources/list'),
				request('resources/templates/list'),
			]);
			expect(list.error?.code).toBe(-32601);
			expect(JSON.stringify([resources, templates])).not.toContain('skill://');
		});

		it('should list all seven skills when on', async () => {
			const capabilities = await connect(true);
			expect(capabilities.extensions).toHaveProperty([EXTENSION]);
			const res = await request('skills/list');
			const skills = res.result?.skills as { frontmatter: { name: string } }[];
			expect(skills.map((skill) => skill.frontmatter.name)).toEqual(SKILLS);
		});

		it('should serve a skill and its reference file when on', async () => {
			await connect(true);
			const base = 'skill://constellation-troubleshooting';
			const [skill, reference] = await Promise.all([
				request('resources/read', { uri: `${base}/SKILL.md` }),
				request('resources/read', { uri: `${base}/references/error-codes.md` }),
			]);
			expect(JSON.stringify(skill.result?.contents)).toContain(
				'# Constellation Troubleshooting',
			);
			expect(JSON.stringify(reference.result?.contents)).toContain(
				'AUTH_ERROR',
			);
		});

		it('should keep serving the tool and other resources when on', async () => {
			await connect(true);
			const [tools, guide] = await Promise.all([
				request('tools/list'),
				request('resources/read', { uri: 'constellation://docs/guide' }),
			]);
			expect(names(tools.result?.tools, 'name')).toEqual(['code_intel']);
			expect(guide.error).toBeUndefined();
		});

		it('should send a public one-hour cache hint where the protocol has one', async () => {
			await connect(true);
			const uri = 'skill://impact-analysis/SKILL.md';
			const results = await Promise.all([
				request('skills/list'),
				request('skills/get', { uri }),
				request('resources/read', { uri }),
			]);
			const hint = modern ? { ttlMs: 3_600_000, cacheScope: 'public' } : {};
			for (const { result } of results) {
				const { ttlMs, cacheScope } = result ?? {};
				expect({ ttlMs, cacheScope }).toEqual(hint);
			}
		});
	});
});
