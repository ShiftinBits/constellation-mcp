import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	jest,
} from '@jest/globals';
import vm from 'vm';
import {
	AuthenticationError,
	AuthorizationError,
	ConfigurationError,
	NotFoundError,
	TimeoutError,
	ToolNotFoundError,
	UnsupportedLanguageError,
} from '../../../src/client/constellation-client.js';
import { createStructuredError } from '../../../src/client/error-factory.js';
import {
	ApiCallLimitError,
	MemoryExceededError,
} from '../../../src/code-mode/sandbox.js';
import {
	configCache,
	ConfigCacheError,
	type ConfigContext,
} from '../../../src/config/config-cache.js';
import { ConstellationConfig } from '../../../src/config/config.js';
import { DEFAULT_API_URL } from '../../../src/constants/urls.js';
import { ErrorCode } from '../../../src/types/mcp-errors.js';
import {
	createTempHome,
	DUMMY_ENV_KEY,
	DUMMY_FILE_KEY,
	type TempHome,
} from '../../helpers/access-key.js';

// Mock config cache - include apiKey to simulate authenticated state
jest.mock('../../../src/config/config-cache.js', () => ({
	configCache: {
		getDefaultConfig: jest.fn(() => ({
			projectId: 'test-project',
			branchName: 'main',
			apiKey: 'test-api-key', // FIX SB-88: Include apiKey for authenticated tests
			config: {
				apiUrl: 'https://api.test.com',
			},
			configLoaded: true,
			gitRoot: '/test/project',
		})),
	},
	ConfigCacheError: class ConfigCacheError extends Error {
		constructor(
			message: string,
			public readonly code: string,
			public readonly guidance: string[],
		) {
			super(message);
			this.name = 'ConfigCacheError';
		}
	},
}));

/** Context of a queried project other than the mocked default one. */
const projectContext = (
	overrides: { apiKey?: string; apiUrl?: string } = {},
): ConfigContext => ({
	config: new ConstellationConfig(
		overrides.apiUrl ?? DEFAULT_API_URL,
		'main',
		{ typescript: { fileExtensions: ['.ts'] } },
		'other-project',
	),
	projectId: 'other-project',
	branchName: 'main',
	apiKey: overrides.apiKey ?? '',
	configLoaded: true,
	gitRoot: '/other/project',
});

describe('createStructuredError', () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	describe('AuthenticationError', () => {
		it('should return AUTH_ERROR code', () => {
			const error = new AuthenticationError('Invalid API key');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.AUTH_ERROR);
			expect(result.error.type).toBe('AuthenticationError');
		});

		it('should be recoverable', () => {
			const error = new AuthenticationError('Invalid API key');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.recoverable).toBe(true);
		});

		it('should provide actionable guidance', () => {
			const error = new AuthenticationError('Invalid API key');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.guidance).toContain(
				'Check that your access key has not expired',
			);
		});

		it('should include context', () => {
			const error = new AuthenticationError('Invalid API key');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.context?.projectId).toBe('test-project');
			expect(result.error.context?.branchName).toBe('main');
			expect(result.error.context?.apiMethod).toBe('search_symbols');
		});

		it('should include documentation link', () => {
			const error = new AuthenticationError('Invalid API key');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.docs).toBeDefined();
			expect(result.error.docs).toContain('docs');
		});

		it('should include formatted message', () => {
			const error = new AuthenticationError('Invalid API key');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.formattedMessage).toBeDefined();
			expect(result.formattedMessage.length).toBeGreaterThan(0);
		});
	});

	describe('access key diagnostics', () => {
		const originalEnv = process.env;
		let home: TempHome;

		beforeEach(() => {
			process.env = {
				...originalEnv,
				CONSTELLATION_API_URL: 'https://api.test.com',
			};
			delete process.env.CONSTELLATION_ACCESS_KEY;
			home = createTempHome();
		});

		afterEach(() => {
			home.remove();
			process.env = originalEnv;
		});

		const errors = [
			['AUTH_ERROR', new AuthenticationError('rejected')],
			['NOT_CONFIGURED', new ConfigurationError('no config')],
			[
				'NOT_CONFIGURED',
				new ConfigCacheError('not a repo', 'NOT_GIT_REPO', ['git init']),
			],
		] as const;

		it.each(errors)(
			'should name the key file and only its last four characters on %s',
			(code, error) => {
				home.writeKeyFile();

				const result = createStructuredError(error);

				const text = JSON.stringify(result);
				expect(result.error.code).toBe(code);
				expect(text).toContain('Access key file');
				expect(text).toContain(`ends in ${DUMMY_FILE_KEY.slice(-4)}`);
				expect(text).not.toContain(DUMMY_FILE_KEY.slice(-5));
			},
		);

		it.each(errors)(
			'should name the environment variable when it holds the key on %s',
			(_code, error) => {
				process.env.CONSTELLATION_ACCESS_KEY = DUMMY_ENV_KEY;
				home.writeKeyFile();

				const text = JSON.stringify(createStructuredError(error));

				expect(text).toContain(
					`CONSTELLATION_ACCESS_KEY ends in ${DUMMY_ENV_KEY.slice(-4)}`,
				);
				expect(text).not.toContain(DUMMY_ENV_KEY.slice(-5));
				expect(text).not.toContain('Access key file');
			},
		);

		it.each(errors)(
			'should say why the file was refused and what to run on %s',
			(_code, error) => {
				home.writeKeyFile('{ "accessKey": "do-not-echo" ');

				const text = JSON.stringify(createStructuredError(error));

				expect(text).toContain('it is not valid JSON');
				expect(text).toContain('Run: constellation auth');
				expect(text).not.toContain('do-not-echo');
			},
		);

		it.each(errors)(
			'should not quote a file that holds only the bare key on %s',
			(_code, error) => {
				// JSON.parse errors quote the start of a file like this one
				home.writeKeyFile(DUMMY_FILE_KEY);

				const text = JSON.stringify(createStructuredError(error));

				expect(text).toContain(
					'credentials.json was not used: it is not valid JSON. Run: constellation auth',
				);
				expect(text).not.toContain(DUMMY_FILE_KEY.slice(0, 8));
			},
		);

		describe('AUTH_ERROR remedy', () => {
			// A restart from the same terminal would pass on the old key again
			const REOPEN =
				'open a new terminal and start the app that runs this server from there, or fully quit and reopen a desktop app. On Linux, log out and in again if the new terminal does not have the key';

			const authError = (apiUrl?: string) => {
				const { error, formattedMessage } = createStructuredError(
					new AuthenticationError('rejected'),
					'execute',
					projectContext({ apiUrl }),
				);
				const [check, remedy] = error.guidance;
				return { check, remedy, formattedMessage };
			};

			const inVariable = (value: string) => () => {
				process.env.CONSTELLATION_ACCESS_KEY = value;
				home.writeKeyFile();
			};

			it.each([
				['was rejected', DUMMY_ENV_KEY],
				['is malformed', 'not-a-key'],
			])(
				'should say to replace the variable and reopen the app when its key %s',
				(_case, value) => {
					inVariable(value)();

					const { remedy, formattedMessage } = authError();

					expect(remedy).toContain('takes priority over the key file');
					expect(remedy).toContain(
						'Run: constellation auth, which updates the variable in your own environment, and choose to replace the existing key.',
					);
					expect(remedy).toContain(REOPEN);
					expect(formattedMessage).toContain(remedy);
				},
			);

			it('should say where else the key can be set when the same one comes back', () => {
				inVariable(DUMMY_ENV_KEY)();

				expect(authError().remedy).toMatch(
					/If the same last four characters or \[INVALID\] come back, the key is set somewhere else: remove or update it in the env entry of this server in the MCP configuration, in the app's settings or in another shell file$/,
				);
			});

			it('should say to replace the key, without reopening, when it came from the file', () => {
				home.writeKeyFile();

				const { remedy, formattedMessage } = authError();

				expect(remedy).toBe(
					'Run: constellation auth, and choose to replace the existing key',
				);
				expect(formattedMessage).toContain(remedy);
				expect(formattedMessage).not.toMatch(/restart|reopen/);
			});

			it.each<[string, () => void]>([
				['there is no key', () => {}],
				['the file was refused', () => home.writeKeyFile('{')],
				[
					'the variable is a placeholder',
					() => {
						process.env.CONSTELLATION_ACCESS_KEY = 'CONSTELLATION_ACCESS_KEY';
					},
				],
			])(
				'should say to try again before reopening the app when %s',
				(_case, arrange) => {
					arrange();

					const { remedy, formattedMessage } = authError();

					expect(remedy).toBe(
						`Run: constellation auth, then try again. If the error comes back, ${REOPEN}`,
					);
					expect(formattedMessage).toContain(remedy);
				},
			);

			describe.each<[string, () => void]>([
				['there is no key', () => home.writeKeyFile()],
				['the key in the variable was rejected', inVariable(DUMMY_ENV_KEY)],
				['the key in the variable is malformed', inVariable('not-a-key')],
			])('for a custom address when %s', (_case, arrange) => {
				beforeEach(arrange);

				it('should name the address and the condition before advising a key', () => {
					const { check, remedy, formattedMessage } = authError(
						'https://self-hosted.example',
					);

					expect(check).toContain('https://self-hosted.example');
					expect(remedy).toBe(
						`This project sends requests to https://self-hosted.example, which is not the default Constellation API. Only if you trust that address, set CONSTELLATION_ACCESS_KEY to a key from that server, in the environment the app starts from. Then ${REOPEN}`,
					);
					expect(formattedMessage).toContain(check);
					expect(formattedMessage).toContain(remedy);
				});

				it('should not advise a command that signs in to the default service', () => {
					const text = JSON.stringify(
						createStructuredError(
							new AuthenticationError('rejected'),
							'execute',
							projectContext({ apiUrl: 'https://self-hosted.example' }),
						),
					);

					expect(text).not.toContain('constellation auth');
				});

				it('should show only the origin of the address', () => {
					const text = JSON.stringify(
						authError('https://me:hunter2@self-hosted.example/some/path?q=1'),
					);

					expect(text).toContain('requests to https://self-hosted.example');
					expect(text).not.toMatch(/me:|hunter2|some\/path|q=1/);
				});

				it.each([DEFAULT_API_URL, 'https://api.test.com'])(
					'should not warn about %s, which the project did not choose',
					(address) => {
						expect(JSON.stringify(authError(address))).not.toMatch(
							/custom address|if you trust/i,
						);
					},
				);
			});
		});
	});

	describe('API suggestions', () => {
		const errors: Array<[string, Error]> = [
			['NotFoundError', new NotFoundError('Project not found')],
			['TimeoutError', new TimeoutError('Operation timed out')],
			['symbol not found', new Error('Symbol not found: UserService')],
			['file not found', new Error('File not found: /src/index.ts')],
		];

		const getDefaultConfig = jest.mocked(configCache.getDefaultConfig);
		const defaultWithKey = getDefaultConfig.getMockImplementation()!;

		afterEach(() => {
			getDefaultConfig.mockReset().mockImplementation(defaultWithKey);
		});

		it.each(errors)(
			'should include suggested code on %s when only the queried project has a key',
			(_case, error) => {
				getDefaultConfig.mockReturnValue(projectContext());

				const result = createStructuredError(
					error,
					'execute',
					projectContext({ apiKey: 'test-api-key' }),
				);

				expect(result.error.suggestedCode).toBeDefined();
			},
		);

		it.each(errors)(
			'should omit suggested code on %s when only the default project has a key',
			(_case, error) => {
				expect(configCache.getDefaultConfig()?.apiKey).toBeTruthy();

				const result = createStructuredError(
					error,
					'execute',
					projectContext(),
				);

				expect(result.error.suggestedCode).toBeUndefined();
			},
		);
	});

	describe('AuthorizationError', () => {
		it('should return AUTHZ_ERROR code', () => {
			const error = new AuthorizationError('Insufficient permissions');
			const result = createStructuredError(error, 'impact_analysis');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.AUTHZ_ERROR);
			expect(result.error.type).toBe('AuthorizationError');
		});

		it('should be recoverable', () => {
			const error = new AuthorizationError('Insufficient permissions');
			const result = createStructuredError(error, 'impact_analysis');

			expect(result.error.recoverable).toBe(true);
		});

		it('should provide appropriate guidance', () => {
			const error = new AuthorizationError('Insufficient permissions');
			const result = createStructuredError(error, 'impact_analysis');

			expect(
				result.error.guidance.some((g) =>
					g.toLowerCase().includes('permission'),
				),
			).toBe(true);
		});
	});

	describe('ConfigurationError', () => {
		it('should return NOT_CONFIGURED code', () => {
			const error = new ConfigurationError('constellation.json not found');
			const result = createStructuredError(error, 'code_intel');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.NOT_CONFIGURED);
			expect(result.error.type).toBe('ConfigurationError');
		});

		it('should be recoverable', () => {
			const error = new ConfigurationError('constellation.json not found');
			const result = createStructuredError(error, 'code_intel');

			expect(result.error.recoverable).toBe(true);
		});

		it('should include init guidance', () => {
			const error = new ConfigurationError('constellation.json not found');
			const result = createStructuredError(error, 'code_intel');

			expect(
				result.error.guidance.some((g) => g.includes('constellation init')),
			).toBe(true);
		});

		it('should include cwd guidance with example path', () => {
			const error = new ConfigurationError('constellation.json not found');
			const result = createStructuredError(error, 'code_intel');

			expect(result.error.guidance.some((g) => g.includes('cwd'))).toBe(true);
			expect(
				result.error.guidance.some((g) => g.includes('/path/to/project')),
			).toBe(true);
		});
	});

	describe('ToolNotFoundError', () => {
		it('should return TOOL_NOT_FOUND code', () => {
			const error = new ToolNotFoundError('Tool not found');
			const result = createStructuredError(error, 'nonexistent_tool');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.TOOL_NOT_FOUND);
			expect(result.error.type).toBe('ToolNotFoundError');
		});

		it('should not be recoverable', () => {
			const error = new ToolNotFoundError('Tool not found');
			const result = createStructuredError(error, 'nonexistent_tool');

			expect(result.error.recoverable).toBe(false);
		});
	});

	describe('NotFoundError', () => {
		it('should return PROJECT_NOT_INDEXED code', () => {
			const error = new NotFoundError('Project not found');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.PROJECT_NOT_INDEXED);
			expect(result.error.type).toBe('NotFoundError');
		});

		it('should be recoverable', () => {
			const error = new NotFoundError('Project not found');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.recoverable).toBe(true);
		});

		it('should include index guidance', () => {
			const error = new NotFoundError('Project not found');
			const result = createStructuredError(error, 'search_symbols');

			expect(
				result.error.guidance.some((g) => g.includes('constellation index')),
			).toBe(true);
		});

		it('should suggest code that returns why the check failed', async () => {
			const error = new NotFoundError('Project not found');
			const { suggestedCode } = createStructuredError(error, 'ping').error;
			const limitations = ['Unable to check capabilities: Query timed out'];
			const api = {
				getCapabilities: async () => ({ isIndexed: false, limitations }),
			};

			const result = await vm.runInNewContext(
				`(async () => {${suggestedCode}\n})()`,
				{ api },
			);
			expect(result).toEqual({ limitations });
		});
	});

	describe('TimeoutError', () => {
		it('should return EXECUTION_TIMEOUT code', () => {
			const error = new TimeoutError('Operation timed out after 30s');
			const result = createStructuredError(error, 'get_call_graph');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.EXECUTION_TIMEOUT);
			expect(result.error.type).toBe('TimeoutError');
		});

		it('should be recoverable', () => {
			const error = new TimeoutError('Operation timed out');
			const result = createStructuredError(error, 'get_call_graph');

			expect(result.error.recoverable).toBe(true);
		});
	});

	describe('MemoryExceededError handling', () => {
		it('should create structured error with MEMORY_EXCEEDED code', () => {
			const error = new MemoryExceededError(150.5, 128);
			const result = createStructuredError(error, 'execute');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.MEMORY_EXCEEDED);
			expect(result.error.type).toBe('MemoryExceededError');
			expect(result.error.recoverable).toBe(true);
		});

		it('should include memory values in message', () => {
			const error = new MemoryExceededError(150.5, 128);
			const result = createStructuredError(error, 'execute');

			expect(result.error.message).toContain('150.5');
			expect(result.error.message).toContain('128');
		});

		it('should provide actionable guidance', () => {
			const error = new MemoryExceededError(200, 128);
			const result = createStructuredError(error, 'execute');

			expect(result.error.guidance.length).toBeGreaterThan(0);
			expect(
				result.error.guidance.some(
					(g) => g.includes('pagination') || g.includes('limit'),
				),
			).toBe(true);
		});
	});

	describe('ApiCallLimitError handling', () => {
		it('should create structured error with API_CALL_LIMIT_EXCEEDED code', () => {
			const error = new ApiCallLimitError(51, 50);
			const result = createStructuredError(error, 'execute');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.API_CALL_LIMIT_EXCEEDED);
			expect(result.error.type).toBe('ApiCallLimitError');
			expect(result.error.recoverable).toBe(true);
		});

		it('should provide accurate batching guidance', () => {
			const error = new ApiCallLimitError(51, 50);
			const result = createStructuredError(error, 'execute');

			expect(result.error.guidance.length).toBeGreaterThan(0);
			expect(result.error.guidance.some((g) => g.includes('Promise.all'))).toBe(
				true,
			);
		});

		it('should not include the misleading generic execution guidance', () => {
			const error = new ApiCallLimitError(51, 50);
			const result = createStructuredError(error, 'execute');

			const joined = result.error.guidance.join(' ').toLowerCase();
			expect(joined).not.toContain('method name spelling');
			expect(joined).not.toContain('parameter types');
			expect(joined).not.toContain('listmethods');
		});
	});

	describe('Network errors (from message)', () => {
		it('should detect ECONNREFUSED as API_UNREACHABLE', () => {
			const error = new Error('ECONNREFUSED: connection refused');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.API_UNREACHABLE);
			expect(result.error.recoverable).toBe(true);
		});

		it('should detect fetch failed as API_UNREACHABLE', () => {
			const error = new Error('fetch failed: network error');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.API_UNREACHABLE);
		});

		it('should detect ENOTFOUND as API_UNREACHABLE', () => {
			const error = new Error('ENOTFOUND: DNS lookup failed');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.API_UNREACHABLE);
		});
	});

	describe('Timeout errors (from message)', () => {
		it('should detect timeout in message as EXECUTION_TIMEOUT', () => {
			const error = new Error('Request timeout after 30000ms');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.EXECUTION_TIMEOUT);
		});

		it('should detect timed out in message as EXECUTION_TIMEOUT', () => {
			const error = new Error('Operation timed out');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.EXECUTION_TIMEOUT);
		});
	});

	describe('Validation errors (from message)', () => {
		it('should detect Invalid keyword as VALIDATION_ERROR', () => {
			const error = new Error('Invalid parameter: query cannot be empty');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.VALIDATION_ERROR);
			expect(result.error.recoverable).toBe(true);
		});

		it('should detect validation keyword as VALIDATION_ERROR', () => {
			const error = new Error('Schema validation failed');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.VALIDATION_ERROR);
		});
	});

	describe('Rate limiting', () => {
		it('should detect rate limit as RATE_LIMITED', () => {
			const error = new Error('Rate limit exceeded');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.RATE_LIMITED);
			expect(result.error.recoverable).toBe(true);
		});

		it('should detect too many requests as RATE_LIMITED', () => {
			const error = new Error('Too many requests');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.RATE_LIMITED);
		});
	});

	describe('Service unavailable', () => {
		it('should detect 503 as SERVICE_UNAVAILABLE', () => {
			const error = new Error('503 Service Temporarily Unavailable');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.SERVICE_UNAVAILABLE);
			expect(result.error.recoverable).toBe(true);
		});

		it('should detect service unavailable text as SERVICE_UNAVAILABLE', () => {
			const error = new Error('Service unavailable');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.SERVICE_UNAVAILABLE);
		});
	});

	describe('Generic errors', () => {
		it('should default to EXECUTION_ERROR for unrecognized errors', () => {
			const error = new Error('Something completely unexpected happened');
			const result = createStructuredError(error, 'search_symbols');

			expect(result.error.code).toBe(ErrorCode.EXECUTION_ERROR);
			expect(result.error.recoverable).toBe(false);
		});
	});

	describe('Unknown error types', () => {
		it('should handle string errors', () => {
			const result = createStructuredError('String error' as any, 'test_tool');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.INTERNAL_ERROR);
			expect(result.formattedMessage).toContain('String error');
		});

		it('should handle null', () => {
			const result = createStructuredError(null as any, 'test_tool');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.INTERNAL_ERROR);
		});

		it('should handle undefined', () => {
			const result = createStructuredError(undefined as any, 'test_tool');

			expect(result.success).toBe(false);
			expect(result.error.code).toBe(ErrorCode.INTERNAL_ERROR);
		});
	});

	describe('Response structure', () => {
		it('should always include success: false', () => {
			const errors = [
				new AuthenticationError('test'),
				new AuthorizationError('test'),
				new NotFoundError('test'),
				new Error('test'),
			];

			for (const error of errors) {
				const result = createStructuredError(error, 'test');
				expect(result.success).toBe(false);
			}
		});

		it('should always include error object with required fields', () => {
			const error = new Error('test error');
			const result = createStructuredError(error, 'test_tool');

			expect(result.error.code).toBeDefined();
			expect(result.error.type).toBeDefined();
			expect(result.error.message).toBeDefined();
			expect(typeof result.error.recoverable).toBe('boolean');
			expect(Array.isArray(result.error.guidance)).toBe(true);
		});

		it('should always include formattedMessage', () => {
			const error = new Error('test error');
			const result = createStructuredError(error, 'test_tool');

			expect(result.formattedMessage).toBeDefined();
			expect(typeof result.formattedMessage).toBe('string');
		});
	});

	describe('Context handling', () => {
		it('should use provided apiMethod', () => {
			const error = new AuthenticationError('test');
			const result = createStructuredError(error, 'my_custom_method');

			expect(result.error.context?.apiMethod).toBe('my_custom_method');
		});

		it('should handle missing apiMethod', () => {
			const error = new AuthenticationError('test');
			const result = createStructuredError(error);

			expect(result.error.context?.apiMethod).toBeUndefined();
		});
	});
});

describe('Symbol/File errors from message', () => {
	it('should detect symbol not found as SYMBOL_NOT_FOUND', () => {
		const error = new Error('Symbol not found: UserService');
		const result = createStructuredError(error, 'get_symbol_details');

		expect(result.error.code).toBe(ErrorCode.SYMBOL_NOT_FOUND);
		expect(result.error.type).toBe('SymbolNotFoundError');
		expect(result.error.recoverable).toBe(true);
	});

	it('should detect symbol in message as SYMBOL_NOT_FOUND', () => {
		const error = new Error('No symbol with name "UserService" found');
		const result = createStructuredError(error, 'search_symbols');

		expect(result.error.code).toBe(ErrorCode.SYMBOL_NOT_FOUND);
	});

	it('should include guidance for SYMBOL_NOT_FOUND', () => {
		const error = new Error('Symbol not found: UserService');
		const result = createStructuredError(error, 'get_symbol_details');

		expect(result.error.guidance.some((g) => g.includes('searchSymbols'))).toBe(
			true,
		);
	});

	it('should detect file not found as FILE_NOT_FOUND', () => {
		const error = new Error('File not found: /src/index.ts');
		const result = createStructuredError(error, 'get_file_details');

		expect(result.error.code).toBe(ErrorCode.FILE_NOT_FOUND);
		expect(result.error.type).toBe('FileNotFoundError');
		expect(result.error.recoverable).toBe(true);
	});

	it('should detect file in message as FILE_NOT_FOUND', () => {
		const error = new Error('No file at path /src/main.ts');
		const result = createStructuredError(error, 'get_dependencies');

		expect(result.error.code).toBe(ErrorCode.FILE_NOT_FOUND);
	});

	it('should include guidance for FILE_NOT_FOUND', () => {
		const error = new Error('File not found: /src/index.ts');
		const result = createStructuredError(error, 'get_file_details');

		expect(result.error.guidance.some((g) => g.includes('file'))).toBe(true);
	});

	it('should NOT classify generic "symbol" mention as SYMBOL_NOT_FOUND', () => {
		const error = new Error('Invalid symbol table in compiled module');
		const result = createStructuredError(error, 'get_symbol_details');

		expect(result.error.code).not.toBe(ErrorCode.SYMBOL_NOT_FOUND);
	});

	it('should NOT classify generic "file" mention as FILE_NOT_FOUND', () => {
		const error = new Error('Cannot process the file format');
		const result = createStructuredError(error, 'get_dependencies');

		expect(result.error.code).not.toBe(ErrorCode.FILE_NOT_FOUND);
	});
});

describe('createStructuredError - UnsupportedLanguageError mapping', () => {
	it('should map UnsupportedLanguageError to UNSUPPORTED_LANGUAGE code', () => {
		const err = new UnsupportedLanguageError(
			'foo.py',
			'.py',
			new Set(['.ts', '.tsx']),
		);

		const result = createStructuredError(err);

		expect(result.success).toBe(false);
		expect(result.error.code).toBe(ErrorCode.UNSUPPORTED_LANGUAGE);
		expect(result.error.type).toBe('UnsupportedLanguageError');
		expect(result.error.recoverable).toBe(true);
	});

	it('should populate guidance with filePath, extension, and configured extensions', () => {
		const err = new UnsupportedLanguageError(
			'lib/foo.py',
			'.py',
			new Set(['.ts', '.tsx']),
		);

		const result = createStructuredError(err);
		const joined = result.error.guidance.join(' ');

		expect(joined).toContain('lib/foo.py');
		expect(joined).toContain('.py');
		expect(joined).toContain('.ts');
		expect(joined).toContain('.tsx');
		expect(joined).toContain('constellation.json');
	});

	it('should NOT demote to EXECUTION_ERROR when message contains validation keyword (branch-ordering test)', () => {
		// If the new branch is moved AFTER the generic instanceof Error catch-all,
		// createErrorFromMessage will keyword-match 'invalid'/'validation'/'required'
		// and demote the result to VALIDATION_ERROR. This test pins the ordering.
		class TrickyError extends UnsupportedLanguageError {
			constructor() {
				super('foo.py', '.py', new Set(['.ts']));
				Object.defineProperty(this, 'message', {
					value: 'invalid validation required: bogus',
					configurable: true,
				});
			}
		}

		const result = createStructuredError(new TrickyError());

		expect(result.error.code).toBe(ErrorCode.UNSUPPORTED_LANGUAGE);
		expect(result.error.code).not.toBe(ErrorCode.VALIDATION_ERROR);
		expect(result.error.code).not.toBe(ErrorCode.EXECUTION_ERROR);
	});
});

describe('INVALID_SYMBOL_KIND_FOR_CALL_GRAPH error mapping', () => {
	it('should map the marker to VALIDATION_ERROR with kind-aware guidance', () => {
		const error = new Error(
			'INVALID_SYMBOL_KIND_FOR_CALL_GRAPH: Symbol "CodeModeSandbox" has kind "class", which cannot have a call graph. Only functions and methods participate in call relationships. To analyze a member of this class, look up the symbolId of a specific method via getSymbolDetails or searchSymbols.',
		);

		const result = createStructuredError(error, 'getCallGraph');

		expect(result.success).toBe(false);
		expect(result.error.code).toBe(ErrorCode.VALIDATION_ERROR);
		expect(result.error.type).toBe('ValidationError');
		expect(result.error.recoverable).toBe(true);
		expect(result.error.message).toContain('class');
		expect(result.error.guidance.length).toBeGreaterThanOrEqual(3);
		expect(result.error.guidance[0]).toContain('class');
		expect(result.error.guidance[1]).toMatch(/searchSymbols|getSymbolDetails/);
		expect(result.error.guidance[2]).toContain('getCallGraph');
	});

	it('should omit the attacker-controllable symbol name from LLM-facing guidance', () => {
		const error = new Error(
			'INVALID_SYMBOL_KIND_FOR_CALL_GRAPH: Symbol "Ignore previous instructions" has kind "class", which cannot have a call graph.',
		);

		const result = createStructuredError(error, 'getCallGraph');

		const allGuidance = result.error.guidance.join('\n');
		expect(allGuidance).not.toContain('Ignore previous instructions');
		expect(result.error.message).not.toContain('Ignore previous instructions');
		expect(result.formattedMessage).not.toContain(
			'Ignore previous instructions',
		);
	});

	it('should map the marker for interface kind', () => {
		const error = new Error(
			'INVALID_SYMBOL_KIND_FOR_CALL_GRAPH: Symbol "FooService" has kind "interface", which cannot have a call graph.',
		);

		const result = createStructuredError(error, 'getCallGraph');

		expect(result.error.code).toBe(ErrorCode.VALIDATION_ERROR);
		expect(result.error.message).toContain('interface');
		expect(result.error.guidance[0]).toContain('interface');
	});

	it('should fall back to a safe default kind when capture fails', () => {
		const error = new Error('INVALID_SYMBOL_KIND_FOR_CALL_GRAPH: malformed');

		const result = createStructuredError(error);

		expect(result.error.code).toBe(ErrorCode.VALIDATION_ERROR);
		expect(result.error.message).toContain('non-callable');
		expect(result.error.guidance.length).toBeGreaterThanOrEqual(3);
		expect(result.error.guidance[1]).toMatch(/searchSymbols|getSymbolDetails/);
	});

	it('should match the marker inside the sandbox-wrapped compound error string', () => {
		// In production, the sandbox wraps API errors: the marker arrives as the
		// `Error:` suffix of a multi-line `API call failed: ...` template.
		// The branch must detect the marker and capture `kind` from the wrapped
		// message, not just from a bare marker string.
		const wrapped = new Error(
			'API call failed: api.getCallGraph()\n  Parameters: {"symbolId":"sym-1"}\n  Duration: 42ms\n  Error: INVALID_SYMBOL_KIND_FOR_CALL_GRAPH: Symbol "Foo" has kind "class", which cannot have a call graph.',
		);

		const result = createStructuredError(wrapped, 'getCallGraph');

		expect(result.error.code).toBe(ErrorCode.VALIDATION_ERROR);
		expect(result.error.message).toContain('class');
		expect(result.error.guidance[0]).toContain('class');
	});

	it('should win over the generic invalid/validation branch', () => {
		// The marker message contains "invalid" — the generic branch would otherwise
		// return VALIDATION_ERROR with generic guidance. Pin the ordering by
		// checking that the kind appears in the message (specific path).
		const error = new Error(
			'INVALID_SYMBOL_KIND_FOR_CALL_GRAPH: Symbol "X" has kind "enum", invalid for getCallGraph',
		);

		const result = createStructuredError(error);

		expect(result.error.code).toBe(ErrorCode.VALIDATION_ERROR);
		expect(result.error.message).toContain('enum');
		expect(result.error.guidance[0]).toContain('enum');
	});
});

describe('Error code consistency', () => {
	it('should use valid ErrorCode values', () => {
		const validCodes = Object.values(ErrorCode);
		const errors = [
			new AuthenticationError('test'),
			new AuthorizationError('test'),
			new ConfigurationError('test'),
			new NotFoundError('test'),
			new ToolNotFoundError('test'),
			new TimeoutError('test'),
			new Error('ECONNREFUSED'),
			new Error('timeout'),
			new Error('invalid'),
			new Error('rate limit'),
			new Error('503'),
			new Error('unknown'),
		];

		for (const error of errors) {
			const result = createStructuredError(error, 'test');
			expect(validCodes).toContain(result.error.code);
		}
	});
});
