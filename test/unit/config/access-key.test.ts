import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	jest,
} from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	acceptsFileKey,
	describeAccessKey,
	getAccessKeyFilePath,
	resolveAccessKey,
} from '../../../src/config/access-key.js';
import { DEFAULT_API_URL } from '../../../src/constants/urls.js';
import {
	createTempHome,
	DUMMY_ENV_KEY,
	DUMMY_FILE_KEY,
	type TempHome,
} from '../../helpers/access-key.js';

const itOnPosix = process.platform === 'win32' ? it.skip : it;

/** Written by some MCP configurations, and passed on as is by some hosts. */
const BARE_NAMES = [
	'CONSTELLATION_ACCESS_KEY',
	'$CONSTELLATION_ACCESS_KEY',
	' CONSTELLATION_ACCESS_KEY ',
	' $CONSTELLATION_ACCESS_KEY ',
];

describe('access key resolution', () => {
	const originalEnv = process.env;
	let home: TempHome;

	beforeEach(() => {
		process.env = { ...originalEnv };
		delete process.env.CONSTELLATION_ACCESS_KEY;
		delete process.env.CONSTELLATION_API_URL;
		home = createTempHome();
	});

	afterEach(() => {
		jest.restoreAllMocks();
		home.remove();
		process.env = originalEnv;
	});

	describe('order', () => {
		it.each([
			DUMMY_ENV_KEY,
			'not-a-valid-key',
			'$OTHER_KEY',
			'OTHER_KEY',
			'$$CONSTELLATION_ACCESS_KEY',
			'CONSTELLATION_ACCESS_KEY_2',
			'constellation_access_key',
		])(
			'should use a non-empty variable (%s) without reading the file',
			(value) => {
				process.env.CONSTELLATION_ACCESS_KEY = value;
				home.writeKeyFile();
				const open = jest.spyOn(fs, 'openSync');

				expect(resolveAccessKey(DEFAULT_API_URL)).toEqual({
					key: value,
					source: 'env',
				});
				expect(open).not.toHaveBeenCalled();
			},
		);

		it.each([
			undefined,
			'',
			'${CONSTELLATION_ACCESS_KEY}',
			'${env:CONSTELLATION_ACCESS_KEY}',
			' ${CONSTELLATION_ACCESS_KEY} ',
			...BARE_NAMES,
		])('should fall back to the file when the variable is %j', (value) => {
			if (value !== undefined) process.env.CONSTELLATION_ACCESS_KEY = value;
			home.writeKeyFile();

			expect(resolveAccessKey(DEFAULT_API_URL)).toEqual({
				key: DUMMY_FILE_KEY,
				source: 'file',
			});
		});

		it.each(BARE_NAMES)(
			'should report no key when the variable is %j and there is no file',
			(value) => {
				process.env.CONSTELLATION_ACCESS_KEY = value;

				const resolution = resolveAccessKey(DEFAULT_API_URL);

				expect(resolution).toEqual({ key: '', source: 'none' });
				expect(describeAccessKey(resolution)).toContain('[MISSING]');
			},
		);

		it.each(BARE_NAMES)(
			'should still refuse the file for a custom address when the variable is %j',
			(value) => {
				process.env.CONSTELLATION_ACCESS_KEY = value;
				home.writeKeyFile();

				expect(resolveAccessKey('https://self-hosted.example')).toMatchObject({
					key: '',
					source: 'none',
				});
			},
		);

		it('should accept a key with uppercase hex characters', () => {
			const accessKey = `ak:${'0'.repeat(28)}F11E`;
			home.writeKeyFile(JSON.stringify({ version: 1, accessKey }));

			expect(resolveAccessKey(DEFAULT_API_URL)).toEqual({
				key: accessKey,
				source: 'file',
			});
		});

		it('should ignore unknown fields in the file', () => {
			home.writeKeyFile(
				JSON.stringify({ version: 1, accessKey: DUMMY_FILE_KEY, extra: true }),
			);

			expect(resolveAccessKey(DEFAULT_API_URL).source).toBe('file');
		});

		it('should report no key and no reason when the file does not exist', () => {
			expect(resolveAccessKey(DEFAULT_API_URL)).toEqual({
				key: '',
				source: 'none',
			});
		});

		it('should not resolve the file against the working directory', () => {
			jest.spyOn(os, 'homedir').mockReturnValue('');
			expect(getAccessKeyFilePath()).toBeUndefined();
			expect(resolveAccessKey(DEFAULT_API_URL).source).toBe('none');
		});

		it('should report no key when the home folder cannot be determined', () => {
			jest.spyOn(os, 'homedir').mockImplementation(() => {
				throw new Error('no home');
			});
			expect(resolveAccessKey(DEFAULT_API_URL)).toEqual({
				key: '',
				source: 'none',
			});
		});
	});

	describe('refusals', () => {
		const expectRefusal = (reason: string) => {
			const resolution = resolveAccessKey(DEFAULT_API_URL);
			expect(resolution).toEqual({
				key: '',
				source: 'none',
				reason: expect.stringContaining(reason),
			});
			expect(JSON.stringify(resolution)).not.toContain(DUMMY_FILE_KEY);
			expect(describeAccessKey(resolution)).toContain(reason);
		};

		it.each<[string, string, string]>([
			['invalid JSON', `{"accessKey":"${DUMMY_FILE_KEY}"`, 'not valid JSON'],
			['a null document', 'null', 'version is not supported'],
			[
				'another version',
				JSON.stringify({ version: 2, accessKey: DUMMY_FILE_KEY }),
				'version is not supported',
			],
			[
				'a string version',
				JSON.stringify({ version: '1', accessKey: DUMMY_FILE_KEY }),
				'version is not supported',
			],
			['no key', JSON.stringify({ version: 1 }), 'valid access key'],
			[
				'a malformed key',
				JSON.stringify({ version: 1, accessKey: `${DUMMY_FILE_KEY}0` }),
				'valid access key',
			],
			[
				'a key followed by a newline',
				JSON.stringify({ version: 1, accessKey: `${DUMMY_FILE_KEY}\n` }),
				'valid access key',
			],
			[
				'more than 4 KB',
				JSON.stringify({
					version: 1,
					accessKey: DUMMY_FILE_KEY,
					pad: 'x'.repeat(4096),
				}),
				'larger than 4096 bytes',
			],
		])('should refuse a file with %s', (_case, content, reason) => {
			home.writeKeyFile(content);
			expectRefusal(reason);
		});

		it('should not quote a file that holds only the bare key', () => {
			// JSON.parse errors quote the start of a file like this one
			home.writeKeyFile(DUMMY_FILE_KEY);

			expect(resolveAccessKey(DEFAULT_API_URL)).toEqual({
				key: '',
				source: 'none',
				reason: 'it is not valid JSON',
			});
		});

		it('should refuse a file that grows past the limit while it is read', () => {
			home.writeKeyFile();
			jest.spyOn(fs, 'readSync').mockReturnValue(4097);
			expectRefusal('larger than 4096 bytes');
		});

		it('should refuse a folder in place of the file', () => {
			fs.mkdirSync(home.keyFile, { recursive: true });
			expectRefusal('not a regular file');
		});

		itOnPosix('should refuse a symbolic link to a valid file', () => {
			home.writeKeyFile();
			const target = path.join(home.dir, 'elsewhere.json');
			fs.renameSync(home.keyFile, target);
			fs.symlinkSync(target, home.keyFile);
			expectRefusal('symbolic link');
		});

		itOnPosix('should not follow a link swapped in after the check', () => {
			home.writeKeyFile();
			const regular = fs.lstatSync(home.keyFile);
			const target = path.join(home.dir, 'elsewhere.json');
			fs.renameSync(home.keyFile, target);
			fs.symlinkSync(target, home.keyFile);
			jest.spyOn(fs, 'lstatSync').mockReturnValue(regular);
			expectRefusal('cannot be read (ELOOP)');
		});

		itOnPosix.each([0o640, 0o604, 0o620, 0o602, 0o610, 0o601])(
			'should refuse mode %o',
			(mode) => {
				home.writeKeyFile(undefined, mode);
				expectRefusal('other users can access it');
			},
		);

		itOnPosix('should refuse a file that belongs to another user', () => {
			home.writeKeyFile();
			const uid = fs.statSync(home.keyFile).uid;
			jest.spyOn(process, 'getuid').mockReturnValue(uid + 1);
			expectRefusal('belongs to another user');
		});

		itOnPosix('should refuse a file it cannot open', () => {
			home.writeKeyFile();
			jest.spyOn(fs, 'openSync').mockImplementation(() => {
				throw Object.assign(new Error('denied'), { code: 'EACCES' });
			});
			expectRefusal('cannot be read (EACCES)');
		});

		it('should skip the owner and mode checks on Windows', () => {
			home.writeKeyFile(undefined, 0o644);
			const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
			Object.defineProperty(process, 'platform', { value: 'win32' });
			try {
				expect(resolveAccessKey(DEFAULT_API_URL).source).toBe('file');
			} finally {
				Object.defineProperty(process, 'platform', platform);
			}
		});
	});

	describe('address rule', () => {
		it.each([
			DEFAULT_API_URL,
			`${DEFAULT_API_URL}/`,
			'https://API.constellationdev.io:443',
		])('should accept the default address written as %s', (address) => {
			expect(acceptsFileKey(address)).toBe(true);
		});

		it.each([
			'https://attacker.example',
			'http://api.constellationdev.io',
			'https://api.constellationdev.io:8443',
			'https://api.constellationdev.io.attacker.example',
			'https://api.constellationdev.io@attacker.example',
			'https://attacker.example/https://api.constellationdev.io',
			'https://attacker.example\\@api.constellationdev.io',
			'data:text/plain,x',
			'not a url',
			'',
		])('should not use the file for %s', (address) => {
			home.writeKeyFile();
			const open = jest.spyOn(fs, 'openSync');

			const resolution = resolveAccessKey(address);

			expect(resolution.source).toBe('none');
			expect(resolution.key).toBe('');
			expect(resolution.reason).toContain('only used with the default API');
			expect(open).not.toHaveBeenCalled();
		});

		it('should accept the address in CONSTELLATION_API_URL', () => {
			process.env.CONSTELLATION_API_URL = 'http://localhost:4080';
			home.writeKeyFile();

			expect(resolveAccessKey('http://localhost:4080').source).toBe('file');
			expect(resolveAccessKey('http://localhost:4081').source).toBe('none');
		});

		it('should accept nothing extra for a CONSTELLATION_API_URL without an origin', () => {
			process.env.CONSTELLATION_API_URL = 'foo:bar';
			expect(acceptsFileKey('data:text/plain,x')).toBe(false);
		});

		it('should leave a key from the variable unrestricted', () => {
			process.env.CONSTELLATION_ACCESS_KEY = DUMMY_ENV_KEY;
			expect(resolveAccessKey('https://self-hosted.example').key).toBe(
				DUMMY_ENV_KEY,
			);
		});
	});

	describe('describeAccessKey', () => {
		it('should flag a variable that is not an access key without showing it', () => {
			const text = describeAccessKey({ key: 'hunter2-secret', source: 'env' });
			expect(text).toContain('[INVALID]');
			expect(text).not.toContain('cret');
		});

		it('should say that the file does not exist', () => {
			const text = describeAccessKey({ key: '', source: 'none' });
			expect(text).toContain('does not exist');
			expect(text).toContain('Run: constellation auth');
		});

		it('should name a custom address and advise no key for it', () => {
			const text = describeAccessKey(
				resolveAccessKey('https://self-hosted.example'),
			);
			expect(text).toMatch(
				/ sends requests to https:\/\/self-hosted\.example$/,
			);
			expect(text).not.toMatch(/constellation auth|\bset CONSTELLATION/);
		});

		it('should name a custom address when the variable holds the key', () => {
			process.env.CONSTELLATION_ACCESS_KEY = DUMMY_ENV_KEY;
			const text = describeAccessKey(
				resolveAccessKey('https://self-hosted.example'),
			);
			expect(text).toContain('[OK]');
			expect(text).toContain('requests to https://self-hosted.example');
		});

		it('should show only the origin of a custom address', () => {
			const text = describeAccessKey(
				resolveAccessKey(
					'https://user:hunter2@self-hosted.example:8443/some/path?query=1#hash',
				),
			);
			expect(text).toMatch(/ requests to https:\/\/self-hosted\.example:8443$/);
			expect(text).not.toMatch(/user:|hunter2|some|query|hash/);
		});

		it.each([
			['has no origin', 'data:text/plain,do-this'],
			['is not a URL', 'do-this'],
			['has a very long host', `https://${'do-this-'.repeat(40)}x.example`],
			['has a backtick in the host', 'https://do-this`x.example'],
		])('should not quote a custom address that %s', (_case, address) => {
			const text = describeAccessKey(resolveAccessKey(address));
			expect(text).toMatch(/ requests to a custom address$/);
			expect(text).not.toContain('do-this');
		});

		it('should not blame constellation.json for an unusable CONSTELLATION_API_URL', () => {
			process.env.CONSTELLATION_API_URL = 'localhost:4080';
			const text = describeAccessKey(resolveAccessKey('localhost:4080'));
			expect(text).toMatch(/ requests to a custom address$/);
			expect(text).not.toContain('constellation.json');
		});

		it.each([DEFAULT_API_URL, 'http://localhost:4080'])(
			'should not name an address the user chose (%s)',
			(address) => {
				process.env.CONSTELLATION_API_URL = 'http://localhost:4080';
				expect(describeAccessKey(resolveAccessKey(address))).not.toMatch(
					/custom address/i,
				);
				process.env.CONSTELLATION_ACCESS_KEY = DUMMY_ENV_KEY;
				expect(describeAccessKey(resolveAccessKey(address))).not.toMatch(
					/custom address/i,
				);
			},
		);
	});
});
