/**
 * The interface offered to code_intel programs does not hand out the access
 * key, in either isolation mode. The sandbox is not a security boundary, and
 * this suite does not claim that it is: see docs/code-mode/SANDBOX-SECURITY.md.
 * The hardened cases fork a real worker, built once for this suite.
 */

import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	jest,
} from '@jest/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveHookSettings } from '../../../src/code-mode/hook-mode.js';
import {
	CodeModeRuntime,
	type SandboxIsolation,
} from '../../../src/code-mode/runtime.js';
import { resolveAccessKey } from '../../../src/config/access-key.js';
import { ConstellationConfig } from '../../../src/config/config.js';
import { DEFAULT_API_URL } from '../../../src/constants/urls.js';
import {
	createTempHome,
	DUMMY_FILE_KEY,
	type TempHome,
} from '../../helpers/access-key.js';

const mockWorker = { path: '', home: '' };

jest.mock('../../../src/code-mode/worker-path.js', () => ({
	get WORKER_PATH() {
		return mockWorker.path;
	},
}));
jest.mock('child_process', () => {
	const actual =
		jest.requireActual<typeof import('node:child_process')>('child_process');
	return {
		...actual,
		// Keep the worker away from the real home folder
		fork: (modulePath: string, args: string[], options: object) =>
			actual.fork(modulePath, args, {
				...options,
				env: { HOME: mockWorker.home, USERPROFILE: mockWorker.home },
			}),
	};
});

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe.each<SandboxIsolation>(['convenience', 'hardened'])(
	'access key exposure in %s isolation',
	(isolation) => {
		const originalEnv = process.env;
		let buildDir: string;
		let home: TempHome;

		beforeAll(() => {
			if (isolation !== 'hardened') return;
			buildDir = fs.mkdtempSync(
				path.join(os.tmpdir(), 'constellation-worker-'),
			);
			execFileSync(
				process.execPath,
				[
					path.join(REPO_ROOT, 'node_modules/tsup/dist/cli-default.js'),
					'src/code-mode/sandbox-worker.ts',
					'--no-config',
					'--format=esm',
					'--target=node20',
					`--out-dir=${buildDir}`,
				],
				{ cwd: REPO_ROOT, stdio: 'pipe' },
			);
			fs.writeFileSync(
				path.join(buildDir, 'package.json'),
				'{"type":"module"}',
			);
			fs.symlinkSync(
				path.join(REPO_ROOT, 'node_modules'),
				path.join(buildDir, 'node_modules'),
				'junction',
			);
			mockWorker.path = path.join(buildDir, 'sandbox-worker.js');
		}, 60_000);

		afterAll(() => {
			if (buildDir) fs.rmSync(buildDir, { recursive: true, force: true });
		});

		beforeEach(() => {
			process.env = { ...originalEnv };
			delete process.env.CONSTELLATION_ACCESS_KEY;
			home = createTempHome();
			home.writeKeyFile();
			mockWorker.home = home.dir;
		});

		afterEach(() => {
			home.remove();
			process.env = originalEnv;
		});

		const run = async (code: string, settings: string[] = []) => {
			const { key, source } = resolveAccessKey(DEFAULT_API_URL);
			expect(source).toBe('file');
			const runtime = new CodeModeRuntime({
				isolation,
				configContext: {
					config: ConstellationConfig.createDefault(),
					projectId: 'proj',
					branchName: 'main',
					apiKey: key,
					apiKeySource: source,
					configLoaded: true,
					gitRoot: home.dir,
				},
			});
			const response = await runtime.execute({
				code,
				hook: {
					event: 'PreToolUse',
					input: { tool: 'x' },
					claimed: [],
					settings: resolveHookSettings(settings),
				},
			});
			expect(JSON.stringify(response)).not.toContain(DUMMY_FILE_KEY.slice(-5));
			return response;
		};

		it('should run programs with a key from the file', async () => {
			const response = await run('return 1 + 1');
			expect(response).toMatchObject({ success: true, result: 2 });
		});

		it.each([
			'return process.env',
			"return require('fs').readFileSync('.constellation/credentials.json')",
			"return (await import('node:fs')).readdirSync('.')",
			'return globalThis',
			"return api.listMethods['constructor']('return process')()",
		])('should reject %s in validation, before it runs', async (code) => {
			const response = await run(code);
			expect(response.success).toBe(false);
			expect(response.error).toContain('Code validation failed');
		});

		it.each(['apiKey', 'accessKey', 'client', 'config', 'configContext'])(
			'should not offer the key as api.%s',
			async (name) => {
				const response = await run(`return api.${name}()`);
				expect(response.success).toBe(false);
				expect(response.error).toContain('Unknown method');
			},
		);

		it('should not hold the key in any visible global', async () => {
			const response = await run(
				'return { api: Object.keys(api), help: api.help(), ' +
					'methods: api.listMethods(), console: String(console.log), hook, ' +
					'names: [typeof apiKey, typeof configContext] }',
			);
			expect(response.success).toBe(true);
			expect(response.result.names).toEqual(['undefined', 'undefined']);
		});

		it('should drop the access key from hook settings', async () => {
			process.env.CONSTELLATION_ACCESS_KEY = DUMMY_FILE_KEY;
			const settings = resolveHookSettings(['CONSTELLATION_ACCESS_KEY']);
			delete process.env.CONSTELLATION_ACCESS_KEY;
			expect(settings).toEqual({});

			const response = await run('return hook.settings', [
				'CONSTELLATION_ACCESS_KEY',
				'CONSTELLATION_API_URL',
			]);
			expect(response.result).toEqual({
				CONSTELLATION_API_URL: process.env.CONSTELLATION_API_URL,
			});
		});
	},
);
