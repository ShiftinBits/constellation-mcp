/**
 * Query Code Graph Tool Registration Tests
 */

import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { HookOutputSchema } from '../../../src/code-mode/hook-mode.js';
import { CodeModeRuntime } from '../../../src/code-mode/runtime.js';
import type { ConfigContext } from '../../../src/config/config-cache.js';
import { ConstellationConfig } from '../../../src/config/config.js';
import { registerQueryCodeGraphTool } from '../../../src/tools/query-code-graph-tool.js';

// Create a mock config for testing
const createMockConfigContext = (): ConfigContext => ({
	config: {
		apiUrl: 'https://api.constellationdev.io',
		branch: 'test-branch',
		languages: { typescript: { fileExtensions: ['.ts'] } },
		projectId: 'test-project',
		validate: jest.fn(),
	} as unknown as ConstellationConfig,
	projectId: 'test-project',
	branchName: 'test-branch',
	apiKey: 'test-key',
	configLoaded: true,
	gitRoot: '/test/project',
});

// Mock worker-path to avoid import.meta.url (not supported in ts-jest CJS mode)
jest.mock('../../../src/code-mode/worker-path.js', () => ({
	WORKER_PATH: '/mocked/path/sandbox-worker.js',
}));

// Mock dependencies
jest.mock('../../../src/code-mode/runtime.js');
jest.mock('../../../src/config/config-cache.js', () => ({
	configCache: {
		getConfigForPath: jest.fn(),
		getDefaultConfig: jest.fn(() => ({
			config: {
				apiUrl: 'https://api.constellationdev.io',
				branch: 'test-branch',
				languages: { typescript: { fileExtensions: ['.ts'] } },
				projectId: 'test-project',
			},
			projectId: 'test-project',
			branchName: 'test-branch',
			apiKey: 'test-key',
			configLoaded: true,
			gitRoot: '/test/project',
		})),
		hasDefaultConfig: jest.fn(() => true),
	},
	ConfigCacheError: class ConfigCacheError extends Error {
		public readonly gitRoot?: string;
		public readonly candidates?: string[];
		constructor(
			message: string,
			public readonly code: string,
			public readonly guidance: string[],
			context?: { gitRoot?: string; candidates?: string[] },
		) {
			super(message);
			this.name = 'ConfigCacheError';
			this.gitRoot = context?.gitRoot;
			this.candidates = context?.candidates;
		}
	},
}));

const MockedCodeModeRuntime = CodeModeRuntime as jest.MockedClass<
	typeof CodeModeRuntime
>;

describe('registerQueryCodeGraphTool', () => {
	let mockServer: any;
	let mockRuntime: jest.Mocked<CodeModeRuntime>;
	let registeredHandler: any;

	beforeEach(() => {
		jest.clearAllMocks();

		// Create mock runtime instance
		mockRuntime = {
			execute: jest.fn(),
			formatResult: jest.fn(),
		} as any;

		MockedCodeModeRuntime.mockImplementation(() => mockRuntime);

		// Create mock MCP server
		mockServer = {
			registerTool: jest.fn((name, config, handler) => {
				registeredHandler = handler;
			}),
		};

		// Register the tool
		registerQueryCodeGraphTool(mockServer);
	});

	describe('tool registration', () => {
		it('should register code_intel tool with server', () => {
			expect(mockServer.registerTool).toHaveBeenCalledWith(
				'code_intel',
				expect.objectContaining({
					title: expect.stringContaining('Code Intelligence'),
					description: expect.stringMatching(/^DECISION RULE:/),
				}),
				expect.any(Function),
			);
		});

		it('should include decision-rule classification in tool description', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			// Pattern interrupt question
			expect(config.description).toContain('Is this a STRUCTURE question');
			expect(config.description).toContain('TEXT question');
			// NOT FOR section clarifies what to use other tools for
			expect(config.description).toContain('NOT FOR:');
			expect(config.description).toContain('literal string search');
			expect(config.description).toContain('Grep/Glob/Read');
		});

		it('should include proactive internal-reasoning triggers in tool description', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			expect(config.description).toContain('USE IMMEDIATELY WHEN');
			expect(config.description).toContain('BEFORE using Edit');
			expect(config.description).toContain(
				'BEFORE exploring an unfamiliar codebase',
			);
			expect(config.description).toContain('BEFORE refactoring');
		});

		it('should lead with DECISION RULE before quick start', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			const decisionRuleIndex = config.description.indexOf('DECISION RULE:');
			const quickStartIndex = config.description.indexOf('QUICK START:');
			expect(decisionRuleIndex).toBeGreaterThanOrEqual(0);
			expect(quickStartIndex).toBeGreaterThan(decisionRuleIndex);
		});

		it('should include sandbox limits in tool description', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			expect(config.description).toContain('Sandbox limits:');
			expect(config.description).toContain('50 api.* calls per execution');
			expect(config.description).toContain('128 MB memory');
		});

		it('should include availability guidance in tool description', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			expect(config.description).toContain('getCapabilities()');
		});

		it('should not use symbolName in impactAnalysis tool description examples', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			expect(config.description).not.toContain('symbolName: "Config"');
		});

		it('should include a quick-start example in tool description', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			expect(config.description).toContain('api.searchSymbols');
			expect(config.description).toContain('QUICK START');
		});

		it('should include wrong-tool detector in tool description', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			expect(config.description).toContain('3+ Grep calls');
			expect(config.description).toContain('STOP');
		});

		it('should include refactoring and planning triggers in tool description', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			expect(config.description).toContain('USE IMMEDIATELY WHEN');
			expect(config.description).toContain('BEFORE refactoring');
		});

		it('should include cwd requirement in tool description', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			expect(config.description).toContain('cwd');
			expect(config.description).toContain('required');
		});

		it('should register with correct input schema including required cwd', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];

			expect(config.inputSchema.shape.code).toBeDefined();
			expect(config.inputSchema.shape.timeout).toBeDefined();
			expect(config.inputSchema.shape.cwd).toBeDefined();
			expect(config.inputSchema.shape.hook).toBeDefined();
		});

		it('should register with correct output schema', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];
			const envelopeShape = config.outputSchema.options[0].shape;

			expect(envelopeShape.success).toBeDefined();
			expect(envelopeShape.result).toBeDefined();
			expect(envelopeShape.logs).toBeDefined();
			expect(envelopeShape.time).toBeDefined();
			expect(envelopeShape.asOfCommit).toBeDefined();
			expect(envelopeShape.error).toBeDefined();
			expect(envelopeShape.timeoutBreakdown).toBeDefined();
		});

		it('should accept the hook output as the second output schema member', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];

			expect(config.outputSchema.options).toHaveLength(2);
			expect(config.outputSchema.options[1]).toBe(HookOutputSchema);
		});

		it('should declare coldStartGraceMs in the timeoutBreakdown output schema', () => {
			const call = mockServer.registerTool.mock.calls[0];
			const config = call[1];

			// Guards the SB-933 fix: the field must be in the Zod outputSchema or
			// strict MCP clients strip it from structuredContent.
			const breakdownShape =
				config.outputSchema.options[0].shape.timeoutBreakdown.unwrap().shape;
			expect(breakdownShape.coldStartGraceMs).toBeDefined();
		});
	});

	describe('tool handler', () => {
		it('should execute JavaScript code successfully', async () => {
			const mockResponse = {
				success: true,
				result: 42,
				logs: ['test log'],
				executionTime: 100,
			};

			mockRuntime.execute.mockResolvedValue(mockResponse);
			mockRuntime.formatResult.mockReturnValue(
				JSON.stringify(mockResponse, null, 2),
			);

			const result = await registeredHandler({
				code: 'return 42;',
				timeout: 5000,
			});

			expect(result.content).toHaveLength(1);
			expect(result.content[0].type).toBe('text');
			expect(result.content[0].text).toContain('"success": true');
			// structuredContent is transformed to match outputSchema (time instead of executionTime)
			expect(result.structuredContent).toEqual({
				success: true,
				result: 42,
				logs: ['test log'],
				time: 100,
			});
			expect(result.isError).toBeUndefined();
		});

		it('should create runtime with correct options', async () => {
			mockRuntime.execute.mockResolvedValue({
				success: true,
				result: null,
			});
			mockRuntime.formatResult.mockReturnValue('{}');

			await registeredHandler({
				code: 'return 1;',
				timeout: 10000,
			});

			expect(MockedCodeModeRuntime).toHaveBeenCalledWith(
				expect.objectContaining({
					timeout: 10000,
					allowConsole: true,
					allowTimers: false,
					configContext: expect.any(Object),
				}),
			);
		});

		it('should use default timeout when not provided', async () => {
			mockRuntime.execute.mockResolvedValue({
				success: true,
				result: null,
			});
			mockRuntime.formatResult.mockReturnValue('{}');

			await registeredHandler({
				code: 'return 1;',
			});

			expect(MockedCodeModeRuntime).toHaveBeenCalledWith(
				expect.objectContaining({
					timeout: 30000,
				}),
			);
		});

		it('should forward an undefined timeout to runtime.execute when omitted', async () => {
			// The estimator distinguishes "no override" from an explicit value.
			// If the handler ever populates `timeout` with the default before
			// calling execute, dynamic estimation is silently bypassed.
			// (Mirrors the "use default timeout" test above which omits `cwd`
			// and relies on configCache.getDefaultConfig — the SDK's Zod
			// `cwd` validation runs before the handler in production but is
			// bypassed in this direct-invocation test.)
			mockRuntime.execute.mockResolvedValue({
				success: true,
				result: null,
			});
			mockRuntime.formatResult.mockReturnValue('{}');

			await registeredHandler({
				code: 'return 1;',
			});

			expect(mockRuntime.execute).toHaveBeenCalledWith({
				code: 'return 1;',
				timeout: undefined,
			});
		});

		it('should pass code to runtime.execute', async () => {
			mockRuntime.execute.mockResolvedValue({
				success: true,
				result: null,
			});
			mockRuntime.formatResult.mockReturnValue('{}');

			const code = 'const x = 42; return x;';
			await registeredHandler({
				code,
				timeout: 5000,
			});

			expect(mockRuntime.execute).toHaveBeenCalledWith({
				code,
				timeout: 5000,
			});
		});

		it('should handle execution errors', async () => {
			const error = new Error('Execution failed');
			mockRuntime.execute.mockRejectedValue(error);

			const result = await registeredHandler({
				code: 'throw new Error("test");',
			});

			expect(result.content[0].type).toBe('text');
			expect(result.content[0].text).toContain('"success": false');
			expect(result.content[0].text).toContain('Execution failed');
			expect(result.isError).toBe(true);
			expect(result.structuredContent).toEqual({
				success: false,
				error: expect.any(String),
				errorDetails: JSON.parse(result.content[0].text).error,
			});
		});

		it('should handle non-Error exceptions', async () => {
			mockRuntime.execute.mockRejectedValue('String error');

			const result = await registeredHandler({
				code: 'throw "error";',
			});

			expect(result.content[0].text).toContain('"success": false');
			expect(result.content[0].text).toContain('String error');
			expect(result.isError).toBe(true);
			expect(result.structuredContent).toEqual({
				success: false,
				error: expect.any(String),
				errorDetails: JSON.parse(result.content[0].text).error,
			});
		});

		it('should include logs in response', async () => {
			const mockResponse = {
				success: true,
				result: 1,
				logs: ['log1', 'log2', 'log3'],
			};

			mockRuntime.execute.mockResolvedValue(mockResponse);
			mockRuntime.formatResult.mockReturnValue(JSON.stringify(mockResponse));

			const result = await registeredHandler({
				code: 'console.log("test"); return 1;',
			});

			expect(result.structuredContent.logs).toEqual(['log1', 'log2', 'log3']);
		});

		it('should include execution time in response', async () => {
			const mockResponse = {
				success: true,
				result: 42,
				executionTime: 250,
			};

			mockRuntime.execute.mockResolvedValue(mockResponse);
			mockRuntime.formatResult.mockReturnValue(JSON.stringify(mockResponse));

			const result = await registeredHandler({
				code: 'return 42;',
			});

			// structuredContent uses 'time' to match outputSchema
			expect(result.structuredContent.time).toBe(250);
		});

		it('should include asOfCommit in structuredContent when present', async () => {
			const commitHash = 'abc123def456abc123def456abc123def456abc1';
			const mockResponse = {
				success: true,
				result: { symbols: [] },
				executionTime: 50,
				asOfCommit: commitHash,
			};

			mockRuntime.execute.mockResolvedValue(mockResponse);
			mockRuntime.formatResult.mockReturnValue(JSON.stringify(mockResponse));

			const result = await registeredHandler({
				code: 'return await api.searchSymbols({ query: "test" });',
			});

			expect(result.structuredContent.asOfCommit).toBe(commitHash);
		});

		it('should preserve timeoutBreakdown.coldStartGraceMs in structuredContent', async () => {
			// Guards the SB-933 fix end-to-end: the cold-start grace must reach the
			// agent via structuredContent, not be dropped by toSchemaCompliantOutput.
			const mockResponse = {
				success: true,
				result: { symbols: [] },
				executionTime: 50,
				timeoutBreakdown: {
					baseMs: 5000,
					calls: [{ method: 'ping', weight: 1 }],
					parallelismFactor: 1,
					estimatedMs: 7000,
					coldStartGraceMs: 10000,
					appliedMs: 17000,
					warnings: ['Cold-start grace +10000ms applied'],
				},
			};

			mockRuntime.execute.mockResolvedValue(mockResponse);
			mockRuntime.formatResult.mockReturnValue(JSON.stringify(mockResponse));

			const result = await registeredHandler({
				code: 'return await api.ping();',
			});

			expect(result.structuredContent.timeoutBreakdown.coldStartGraceMs).toBe(
				10000,
			);
			expect(result.structuredContent.timeoutBreakdown.appliedMs).toBe(17000);
		});

		it('should include lastIndexedAt in structuredContent when present', async () => {
			const timestamp = '2025-01-28T10:30:00.000Z';
			const mockResponse = {
				success: true,
				result: { symbols: [] },
				executionTime: 50,
				lastIndexedAt: timestamp,
			};

			mockRuntime.execute.mockResolvedValue(mockResponse);
			mockRuntime.formatResult.mockReturnValue(JSON.stringify(mockResponse));

			const result = await registeredHandler({
				code: 'return await api.searchSymbols({ query: "test" });',
			});

			expect(result.structuredContent.lastIndexedAt).toBe(timestamp);
		});

		it('should not include lastIndexedAt in structuredContent when absent', async () => {
			const mockResponse = {
				success: true,
				result: 42,
				executionTime: 10,
			};

			mockRuntime.execute.mockResolvedValue(mockResponse);
			mockRuntime.formatResult.mockReturnValue(JSON.stringify(mockResponse));

			const result = await registeredHandler({
				code: 'return 42;',
			});

			expect(result.structuredContent.lastIndexedAt).toBeUndefined();
		});

		it('should include resultContext in structuredContent when present', async () => {
			const context = {
				reason: 'no_matches',
				branchIndexed: true,
				indexedFileCount: 42,
			};
			const mockResponse = {
				success: true,
				result: { symbols: [] },
				executionTime: 50,
				resultContext: context,
			};

			mockRuntime.execute.mockResolvedValue(mockResponse);
			mockRuntime.formatResult.mockReturnValue(JSON.stringify(mockResponse));

			const result = await registeredHandler({
				code: 'return await api.searchSymbols({ query: "test" });',
			});

			expect(result.structuredContent.resultContext).toEqual(context);
		});

		it('should not include resultContext in structuredContent when absent', async () => {
			const mockResponse = {
				success: true,
				result: 42,
				executionTime: 10,
			};

			mockRuntime.execute.mockResolvedValue(mockResponse);
			mockRuntime.formatResult.mockReturnValue(JSON.stringify(mockResponse));

			const result = await registeredHandler({
				code: 'return 42;',
			});

			expect(result.structuredContent.resultContext).toBeUndefined();
		});

		it('should not include asOfCommit in structuredContent when absent', async () => {
			const mockResponse = {
				success: true,
				result: 42,
				executionTime: 10,
			};

			mockRuntime.execute.mockResolvedValue(mockResponse);
			mockRuntime.formatResult.mockReturnValue(JSON.stringify(mockResponse));

			const result = await registeredHandler({
				code: 'return 42;',
			});

			expect(result.structuredContent.asOfCommit).toBeUndefined();
		});
	});

	describe('configuration error handling', () => {
		it('should return setup instructions when config has initialization error', async () => {
			// Import the mocked configCache
			const { configCache } =
				await import('../../../src/config/config-cache.js');

			// Mock configCache to return config with initialization error
			(configCache.getDefaultConfig as jest.Mock).mockReturnValue({
				config: {
					apiUrl: 'https://api.constellationdev.io',
					branch: '',
					languages: {},
					projectId: '',
				},
				projectId: '',
				branchName: '',
				apiKey: '',
				configLoaded: false,
				gitRoot: '/test/project',
				initializationError: 'Configuration file not found',
			});

			// Re-register tool with error config
			const newServer = {
				registerTool: jest.fn((name, config, handler) => {
					registeredHandler = handler;
				}),
			} as any;
			registerQueryCodeGraphTool(newServer);

			const result = await registeredHandler({
				code: 'return 42;',
			});

			expect(result.isError).toBe(true);
			expect(result.content[0].text.toLowerCase()).toContain('configuration');
			expect(mockRuntime.execute).not.toHaveBeenCalled();
			expect(result.structuredContent).toBeDefined();
			expect(result.structuredContent.success).toBe(false);

			// Restore original mock
			(configCache.getDefaultConfig as jest.Mock).mockReturnValue({
				config: {
					apiUrl: 'https://api.constellationdev.io',
					branch: 'test-branch',
					languages: { typescript: { fileExtensions: ['.ts'] } },
					projectId: 'test-project',
				},
				projectId: 'test-project',
				branchName: 'test-branch',
				apiKey: 'test-key',
				configLoaded: true,
				gitRoot: '/test/project',
			});
		});
	});

	describe('response format', () => {
		it('should return content with text type', async () => {
			mockRuntime.execute.mockResolvedValue({
				success: true,
				result: 'test',
			});
			mockRuntime.formatResult.mockReturnValue(
				'{"success":true,"result":"test"}',
			);

			const result = await registeredHandler({
				code: 'return "test";',
			});

			expect(result.content).toBeInstanceOf(Array);
			expect(result.content[0]).toHaveProperty('type', 'text');
			expect(result.content[0]).toHaveProperty('text');
		});

		it('should include structured content for successful execution', async () => {
			const response = {
				success: true,
				result: { data: 'value' },
				logs: [],
			};

			mockRuntime.execute.mockResolvedValue(response);
			mockRuntime.formatResult.mockReturnValue(JSON.stringify(response));

			const result = await registeredHandler({
				code: 'return { data: "value" };',
			});

			expect(result.structuredContent).toBeDefined();
			// structuredContent is transformed to match outputSchema (empty arrays are excluded)
			expect(result.structuredContent).toEqual({
				success: true,
				result: { data: 'value' },
			});
		});

		it('should include structured content for errors', async () => {
			mockRuntime.execute.mockRejectedValue(new Error('Test error'));

			const result = await registeredHandler({
				code: 'throw new Error();',
			});

			expect(result.structuredContent).toBeDefined();
			expect(result.structuredContent).toEqual({
				success: false,
				error: expect.any(String),
				errorDetails: JSON.parse(result.content[0].text).error,
			});
			expect(result.isError).toBe(true);
		});
	});

	describe('input validation', () => {
		it('should reject code exceeding 100KB size limit', async () => {
			// Create code just over 100KB (100 * 1024 + 1 bytes)
			const largeCode = 'a'.repeat(100 * 1024 + 1);

			const result = await registeredHandler({
				code: largeCode,
			});

			expect(result.isError).toBe(true);

			// Parse the JSON response
			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.success).toBe(false);
			expect(parsed.error.code).toBe('VALIDATION_ERROR');
			expect(parsed.error.type).toBe('ValidationError');
			expect(parsed.error.message).toContain('exceeds maximum allowed');
			expect(parsed.error.recoverable).toBe(true);
			expect(parsed.error.guidance).toContain(
				'Reduce code size by removing unnecessary code',
			);
			expect(result.structuredContent).toEqual({
				success: false,
				error: expect.stringContaining('exceeds maximum'),
				errorDetails: JSON.parse(result.content[0].text).error,
			});

			// Should not call runtime.execute
			expect(mockRuntime.execute).not.toHaveBeenCalled();
		});

		it('should accept code at exactly 100KB size limit', async () => {
			// Create code at exactly 100KB (100 * 1024 bytes)
			const maxCode = 'a'.repeat(100 * 1024);

			mockRuntime.execute.mockResolvedValue({
				success: true,
				result: 'ok',
			});
			mockRuntime.formatResult.mockReturnValue(
				'{"success":true,"result":"ok"}',
			);

			const result = await registeredHandler({
				code: maxCode,
			});

			// Should call runtime.execute since it's at the limit, not over
			expect(mockRuntime.execute).toHaveBeenCalled();
			expect(result.isError).toBeUndefined();
		});

		it('should reject code containing binary/control characters', async () => {
			// Code with null byte (control character)
			const codeWithNull = 'return 1;\x00';

			const result = await registeredHandler({
				code: codeWithNull,
			});

			expect(result.isError).toBe(true);

			// Parse the JSON response
			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.success).toBe(false);
			expect(parsed.error.code).toBe('VALIDATION_ERROR');
			expect(parsed.error.type).toBe('ValidationError');
			expect(parsed.error.message).toContain('binary or control characters');
			expect(parsed.error.recoverable).toBe(true);
			expect(parsed.error.guidance).toContain(
				'Ensure code is valid UTF-8 text',
			);
			expect(result.structuredContent).toEqual({
				success: false,
				error: expect.stringContaining('binary or control'),
				errorDetails: JSON.parse(result.content[0].text).error,
			});

			// Should not call runtime.execute
			expect(mockRuntime.execute).not.toHaveBeenCalled();
		});

		it('should reject code with other control characters', async () => {
			// Code with backspace character (\x08)
			const codeWithBackspace = 'return 1;\x08';

			const result = await registeredHandler({
				code: codeWithBackspace,
			});

			expect(result.isError).toBe(true);
			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.error.code).toBe('VALIDATION_ERROR');
			expect(parsed.error.message).toContain('binary or control characters');
		});

		it('should allow code with common whitespace characters', async () => {
			// Code with tabs, newlines, and carriage returns (should be allowed)
			const codeWithWhitespace = 'const x = 1;\n\treturn x;\r\n';

			mockRuntime.execute.mockResolvedValue({
				success: true,
				result: 1,
			});
			mockRuntime.formatResult.mockReturnValue('{"success":true,"result":1}');

			const result = await registeredHandler({
				code: codeWithWhitespace,
			});

			// Should call runtime.execute since whitespace is allowed
			expect(mockRuntime.execute).toHaveBeenCalled();
			expect(result.isError).toBeUndefined();
		});

		it('should validate size before binary character check', async () => {
			// Large code with binary character - should fail on size first
			const largeCodeWithBinary = 'a'.repeat(100 * 1024 + 1) + '\x00';

			const result = await registeredHandler({
				code: largeCodeWithBinary,
			});

			expect(result.isError).toBe(true);
			const parsed = JSON.parse(result.content[0].text);
			// Should be size error, not binary error (size is checked first)
			expect(parsed.error.message).toContain('exceeds maximum allowed');
		});
	});

	describe('structured error responses', () => {
		it('should return structured JSON for runtime structuredError', async () => {
			const structuredError = {
				success: false as const,
				error: {
					code: 'AUTH_ERROR' as const,
					type: 'AuthenticationError',
					message: 'Invalid API key',
					recoverable: true,
					guidance: ['Run: constellation auth'],
				},
				formattedMessage: 'Authentication failed',
			};

			mockRuntime.execute.mockResolvedValue({
				success: false,
				error: 'Authentication failed',
				structuredError,
				executionTime: 10,
			});

			const result = await registeredHandler({
				code: 'return await api.searchSymbols({});',
			});

			expect(result.isError).toBe(true);
			expect(result.content).toHaveLength(1);
			expect(result.content[0].type).toBe('text');

			// Parse the JSON response
			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.success).toBe(false);
			expect(parsed.error.code).toBe('AUTH_ERROR');
			expect(parsed.error.type).toBe('AuthenticationError');
			expect(result.structuredContent).toEqual({
				success: false,
				error: 'Invalid API key',
				errorDetails: JSON.parse(result.content[0].text).error,
			});
		});

		it('should surface timeoutBreakdown on the structuredError path', async () => {
			// EXECUTION_TIMEOUT is the most common error where the agent
			// needs to see what budget was attempted to know how to scope down.
			const structuredError = {
				success: false as const,
				error: {
					code: 'EXECUTION_TIMEOUT' as const,
					type: 'TimeoutError',
					message: 'Operation timed out',
					recoverable: true,
					guidance: ['Pass an explicit `timeout` to override.'],
				},
				formattedMessage: 'Timed out',
			};
			const breakdown = {
				baseMs: 5000,
				calls: [{ method: 'findOrphanedCode' as const, weight: 8 }],
				parallelismFactor: 1,
				estimatedMs: 21_000,
				coldStartGraceMs: 0,
				appliedMs: 21_000,
				warnings: [],
			};

			mockRuntime.execute.mockResolvedValue({
				success: false,
				error: 'Timed out',
				structuredError,
				executionTime: 21_000,
				timeoutBreakdown: breakdown,
			});

			const result = await registeredHandler({
				code: 'await api.findOrphanedCode({});',
			});

			expect(result.isError).toBe(true);
			expect(result.structuredContent).toEqual({
				success: false,
				error: 'Operation timed out',
				errorDetails: JSON.parse(result.content[0].text).error,
				timeoutBreakdown: breakdown,
			});
		});

		it('should include error.code in structured JSON response', async () => {
			const structuredError = {
				success: false as const,
				error: {
					code: 'PROJECT_NOT_INDEXED' as const,
					type: 'NotFoundError',
					message: 'Project not found',
					recoverable: true,
					guidance: ['Run: constellation index'],
				},
				formattedMessage: 'Project not indexed',
			};

			mockRuntime.execute.mockResolvedValue({
				success: false,
				error: 'Project not indexed',
				structuredError,
				executionTime: 10,
			});

			const result = await registeredHandler({
				code: 'return await api.searchSymbols({});',
			});

			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.error.code).toBe('PROJECT_NOT_INDEXED');
		});

		it('should include guidance array in structured JSON response', async () => {
			const structuredError = {
				success: false as const,
				error: {
					code: 'NOT_CONFIGURED' as const,
					type: 'ConfigurationError',
					message: 'constellation.json not found',
					recoverable: true,
					guidance: [
						'Run: constellation init',
						'Run: constellation auth',
						'Run: constellation index',
					],
				},
				formattedMessage: 'Configuration error',
			};

			mockRuntime.execute.mockResolvedValue({
				success: false,
				error: 'Configuration error',
				structuredError,
				executionTime: 5,
			});

			const result = await registeredHandler({
				code: 'return 42;',
			});

			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.error.guidance).toHaveLength(3);
			expect(parsed.error.guidance).toContain('Run: constellation init');
		});

		it('should include context in structured JSON response when present', async () => {
			const structuredError = {
				success: false as const,
				error: {
					code: 'AUTH_ERROR' as const,
					type: 'AuthenticationError',
					message: 'Invalid API key',
					recoverable: true,
					guidance: ['Run: constellation auth'],
					context: {
						tool: 'search_symbols',
						projectId: 'test-project',
						branchName: 'main',
						apiMethod: 'searchSymbols',
					},
				},
				formattedMessage: 'Authentication failed',
			};

			mockRuntime.execute.mockResolvedValue({
				success: false,
				error: 'Authentication failed',
				structuredError,
				executionTime: 10,
			});

			const result = await registeredHandler({
				code: 'return await api.searchSymbols({});',
			});

			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.error.context).toBeDefined();
			expect(parsed.error.context.projectId).toBe('test-project');
		});

		it('should set isError: true for structuredError responses', async () => {
			const structuredError = {
				success: false as const,
				error: {
					code: 'EXECUTION_ERROR' as const,
					type: 'Error',
					message: 'Execution failed',
					recoverable: false,
					guidance: [],
				},
				formattedMessage: 'Execution error',
			};

			mockRuntime.execute.mockResolvedValue({
				success: false,
				error: 'Execution failed',
				structuredError,
				executionTime: 10,
			});

			const result = await registeredHandler({
				code: 'throw new Error("test");',
			});

			expect(result.isError).toBe(true);
		});

		it('should include formattedMessage in structured JSON response', async () => {
			const structuredError = {
				success: false as const,
				error: {
					code: 'API_UNREACHABLE' as const,
					type: 'Error',
					message: 'ECONNREFUSED',
					recoverable: true,
					guidance: ['Check if the API server is running'],
				},
				formattedMessage:
					'API server is unreachable. Check if constellation-core is running.',
			};

			mockRuntime.execute.mockResolvedValue({
				success: false,
				error: 'ECONNREFUSED',
				structuredError,
				executionTime: 50,
			});

			const result = await registeredHandler({
				code: 'return await api.searchSymbols({});',
			});

			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.formattedMessage).toContain('API server is unreachable');
		});

		it('should include recoverable flag in structured JSON response', async () => {
			const structuredError = {
				success: false as const,
				error: {
					code: 'TOOL_NOT_FOUND' as const,
					type: 'ToolNotFoundError',
					message: 'Tool not found',
					recoverable: false,
					guidance: ['Check tool name spelling'],
				},
				formattedMessage: 'Tool not found',
			};

			mockRuntime.execute.mockResolvedValue({
				success: false,
				error: 'Tool not found',
				structuredError,
				executionTime: 10,
			});

			const result = await registeredHandler({
				code: 'return await api.nonExistentTool({});',
			});

			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.error.recoverable).toBe(false);
		});

		it('should return structured JSON for config initialization error', async () => {
			// Import the mocked configCache
			const { configCache } =
				await import('../../../src/config/config-cache.js');

			// Mock configCache to return config with initialization error
			(configCache.getDefaultConfig as jest.Mock).mockReturnValue({
				config: {
					apiUrl: 'https://api.constellationdev.io',
					branch: '',
					languages: {},
					projectId: '',
				},
				projectId: '',
				branchName: '',
				apiKey: '',
				configLoaded: false,
				gitRoot: '/test/project',
				initializationError: 'constellation.json not found',
			});

			// Re-register tool with error config
			const newServer = {
				registerTool: jest.fn((name, config, handler) => {
					registeredHandler = handler;
				}),
			} as any;
			registerQueryCodeGraphTool(newServer);

			const result = await registeredHandler({
				code: 'return 42;',
			});

			expect(result.isError).toBe(true);

			// Parse the JSON response
			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.success).toBe(false);
			expect(parsed.error.code).toBe('NOT_CONFIGURED');
			expect(parsed.error.type).toBe('ConfigurationError');
			expect(parsed.error.recoverable).toBe(true);
			expect(result.structuredContent).toEqual({
				success: false,
				error: expect.any(String),
				errorDetails: JSON.parse(result.content[0].text).error,
			});

			// Restore original mock
			(configCache.getDefaultConfig as jest.Mock).mockReturnValue({
				config: {
					apiUrl: 'https://api.constellationdev.io',
					branch: 'test-branch',
					languages: { typescript: { fileExtensions: ['.ts'] } },
					projectId: 'test-project',
				},
				projectId: 'test-project',
				branchName: 'test-branch',
				apiKey: 'test-key',
				configLoaded: true,
				gitRoot: '/test/project',
			});
		});

		it('should return CWD_NOT_INDEXED structured error and skip sandbox when cwd has no constellation.json', async () => {
			const { configCache, ConfigCacheError } =
				await import('../../../src/config/config-cache.js');
			// Candidates are project root DIRECTORIES (directly usable as `cwd`),
			// not the constellation.json file paths themselves.
			const candidates = [
				'/workspace/constellation-core',
				'/workspace/constellation-mcp',
			];

			(configCache.getConfigForPath as jest.Mock).mockImplementationOnce(() => {
				throw new (ConfigCacheError as any)(
					"No constellation.json found at git root '/workspace' (2 candidate project roots discovered)",
					'CWD_NOT_INDEXED',
					[
						"No constellation.json was found at git root '/workspace'.",
						'Discovered 2 candidate project roots: /workspace/constellation-core, /workspace/constellation-mcp',
						'Re-invoke `code_intel` with `cwd` set to one of these project roots.',
						'The Constellation workspace is multi-project: each project owns its own constellation.json at its repo root.',
					],
					{ gitRoot: '/workspace', candidates },
				);
			});

			const result = await registeredHandler({
				code: 'return await api.searchSymbols({query:"x"});',
				cwd: '/workspace',
			});

			expect(result.isError).toBe(true);

			// Hard-block: sandbox must NOT have been instantiated for this failure.
			expect(MockedCodeModeRuntime).not.toHaveBeenCalled();
			expect(mockRuntime.execute).not.toHaveBeenCalled();

			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.success).toBe(false);
			expect(parsed.error.code).toBe('CWD_NOT_INDEXED');
			expect(parsed.error.recoverable).toBe(true);
			expect(parsed.error.context.gitRoot).toBe('/workspace');
			expect(parsed.error.context.candidates).toEqual(candidates);
			expect(parsed.error.guidance.join(' ')).toContain('Re-invoke');
			expect(parsed.error.guidance.join(' ')).toContain('multi-project');

			// projectId/branchName must NOT appear with placeholder 'unknown'
			// values: config never resolved, so surfacing them would mislead.
			expect(parsed.error.context.projectId).toBeUndefined();
			expect(parsed.error.context.branchName).toBeUndefined();

			// suggestedCode must contain a literal corrected invocation so the
			// agent has an unambiguous recovery action (no same-cwd retry loop).
			expect(parsed.error.suggestedCode).toBeDefined();
			expect(parsed.error.suggestedCode).toContain('code_intel');
			expect(parsed.error.suggestedCode).toContain(candidates[0]);
		});

		it('should return CWD_NOT_INDEXED with empty candidates when no project roots discovered', async () => {
			const { configCache, ConfigCacheError } =
				await import('../../../src/config/config-cache.js');

			(configCache.getConfigForPath as jest.Mock).mockImplementationOnce(() => {
				throw new (ConfigCacheError as any)(
					"No constellation.json found at git root '/empty-repo'",
					'CWD_NOT_INDEXED',
					[
						"No constellation.json was found at git root '/empty-repo', and no candidate project roots were discovered under it.",
						'Run `constellation init` inside the target project, then `constellation auth` and `constellation index`.',
					],
					{ gitRoot: '/empty-repo', candidates: [] },
				);
			});

			const result = await registeredHandler({
				code: 'return await api.searchSymbols({query:"x"});',
				cwd: '/empty-repo',
			});

			expect(result.isError).toBe(true);
			expect(MockedCodeModeRuntime).not.toHaveBeenCalled();

			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.error.code).toBe('CWD_NOT_INDEXED');
			expect(parsed.error.context.candidates).toEqual([]);
			expect(parsed.error.guidance.join(' ')).toContain('constellation init');
			// No suggestedCode when there are no candidates to point at.
			expect(parsed.error.suggestedCode).toBeUndefined();
		});

		it('should return structured JSON for caught exceptions', async () => {
			mockRuntime.execute.mockRejectedValue(new Error('Unexpected error'));

			const result = await registeredHandler({
				code: 'throw new Error("test");',
			});

			expect(result.isError).toBe(true);

			// Parse the JSON response
			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.success).toBe(false);
			expect(parsed.error.code).toBeDefined();
			expect(parsed.error.type).toBe('ExecutionError');
			expect(parsed.error.message).toContain('Unexpected error');
			expect(result.structuredContent).toEqual({
				success: false,
				error: expect.stringContaining('Unexpected error'),
				errorDetails: JSON.parse(result.content[0].text).error,
			});
		});

		it('should keep error as the message string and put the details in errorDetails', async () => {
			const structuredError = {
				success: false as const,
				error: {
					code: 'AUTH_ERROR' as const,
					type: 'AuthenticationError',
					message: 'Invalid API key',
					recoverable: true,
					guidance: ['Run: constellation auth'],
					context: {
						tool: 'code_intel',
						projectId: 'test-project',
						branchName: 'main',
					},
					docs: 'https://docs.example.com/auth',
				},
				formattedMessage: 'Authentication failed - check your key',
			};

			mockRuntime.execute.mockResolvedValue({
				success: false,
				error: 'Authentication failed',
				structuredError,
				executionTime: 10,
			});

			const result = await registeredHandler({
				code: 'return await api.searchSymbols({});',
			});

			expect(result.structuredContent).toEqual({
				success: false,
				error: 'Invalid API key',
				errorDetails: JSON.parse(result.content[0].text).error,
			});
			expect(result.structuredContent.errorDetails).toEqual(
				structuredError.error,
			);

			// The text content still holds the full response
			const parsed = JSON.parse(result.content[0].text);
			expect(parsed.error.code).toBe('AUTH_ERROR');
			expect(parsed.error.guidance).toContain('Run: constellation auth');
			expect(parsed.error.context.projectId).toBe('test-project');
			expect(parsed.formattedMessage).toBe(
				'Authentication failed - check your key',
			);
		});
	});
	describe('language guard structured error wrapping', () => {
		it('should set isError:true and surface UNSUPPORTED_LANGUAGE in structuredContent when runtime returns guard rejection', async () => {
			const structuredError = {
				success: false,
				error: {
					code: 'UNSUPPORTED_LANGUAGE',
					type: 'UnsupportedLanguageError',
					message: "Unsupported file extension '.py' for filePath 'foo.py'.",
					recoverable: true,
					guidance: [
						"The filePath 'foo.py' has extension '.py', which is not configured for this project.",
						'Configured extensions: .ts, .tsx',
						"Either query a file with a configured extension, or add '.py' to constellation.json under a language entry's fileExtensions.",
					],
					context: {
						projectId: 'test-project',
						branchName: 'test-branch',
						apiMethod: 'execute',
					},
				},
				formattedMessage:
					"Unsupported file extension '.py' for filePath 'foo.py'.",
			};

			mockRuntime.execute.mockResolvedValue({
				success: false,
				structuredError,
			} as any);

			const result = await registeredHandler({
				code: "return await api.getDependencies({ filePath: 'foo.py' });",
			});

			expect(result.isError).toBe(true);
			expect(result.content[0].type).toBe('text');
			expect(result.content[0].text).toContain('UNSUPPORTED_LANGUAGE');
			expect(result.content[0].text).toContain("'foo.py'");
			expect(result.content[0].text).toContain('.ts');

			expect(result.structuredContent).toBeDefined();
			expect(result.structuredContent.success).toBe(false);
			expect(result.structuredContent.error).toBe(
				structuredError.error.message,
			);
			expect(result.structuredContent.errorDetails).toEqual(
				structuredError.error,
			);
		});
	});
});
