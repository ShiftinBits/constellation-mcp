import { jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Obvious dummies in the shape of real keys. */
export const DUMMY_FILE_KEY = `ak:${'0'.repeat(28)}f11e`;
export const DUMMY_ENV_KEY = `ak:${'0'.repeat(28)}e000`;

export interface TempHome {
	dir: string;
	keyFile: string;
	/** Write the key file; `content` defaults to a valid file. */
	writeKeyFile(content?: string, mode?: number): void;
	remove(): void;
}

/** Point `os.homedir()` at a temporary folder until `remove()` is called. */
export function createTempHome(): TempHome {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'constellation-home-'));
	const keyFile = path.join(dir, '.constellation', 'credentials.json');
	const homedir = jest.spyOn(os, 'homedir').mockReturnValue(dir);
	return {
		dir,
		keyFile,
		writeKeyFile(
			content = JSON.stringify({ version: 1, accessKey: DUMMY_FILE_KEY }),
			mode = 0o600,
		) {
			fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
			fs.writeFileSync(keyFile, content);
			fs.chmodSync(keyFile, mode);
		},
		remove() {
			homedir.mockRestore();
			fs.rmSync(dir, { recursive: true, force: true });
		},
	};
}
