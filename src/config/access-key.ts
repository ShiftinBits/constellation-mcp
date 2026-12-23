/**
 * Access key resolution
 *
 * The only place that reads the access key. The CONSTELLATION_ACCESS_KEY
 * environment variable always wins; the private key file written by
 * `constellation auth` is the fallback.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_API_URL } from '../constants/urls.js';

/** The key file as shown to users; never the expanded path. */
const ACCESS_KEY_FILE_LABEL = '~/.constellation/credentials.json';
const ACCESS_KEY_FILE_VERSION = 1;
const MAX_ACCESS_KEY_FILE_BYTES = 4096;
const FILE_KEY_PATTERN = /^ak:[0-9a-f]{32}$/i;
/**
 * What a host that does not expand variables passes on: `${NAME}`, or the name
 * of this variable with or without `$`, as some MCP configurations write it.
 */
const UNEXPANDED_PLACEHOLDER_PATTERN =
	/^\s*(?:\$\{[^}]*\}|\$?CONSTELLATION_ACCESS_KEY)\s*$/;
/** An origin that is safe to print: short, and without quotes or backticks. */
const PRINTABLE_ORIGIN_PATTERN = /^[\w.:/[\]-]{1,280}$/;

const NOT_A_REGULAR_FILE = 'it is a symbolic link or not a regular file';
const TOO_LARGE = `it is larger than ${MAX_ACCESS_KEY_FILE_BYTES} bytes`;
const NOT_FOR_CUSTOM_ADDRESS =
	'it is only used with the default API address or the one in CONSTELLATION_API_URL';

export type AccessKeySource = 'env' | 'file' | 'none';

export interface AccessKeyResolution {
	/** The access key, or an empty string when `source` is `none`. */
	key: string;
	source: AccessKeySource;
	/** Why the key file was not used. Never holds the key or file content. */
	reason?: string;
	/**
	 * Set when the project chose the address, so that messages can name it
	 * before they advise a key. Holds only the origin, never the raw `apiUrl`.
	 */
	customAddress?: string;
}

/**
 * Absolute path of the private key file, or undefined when there is no usable
 * home directory. A relative home would resolve against the working directory,
 * which the project controls.
 */
export function getAccessKeyFilePath(): string | undefined {
	try {
		const home = os.homedir();
		return path.isAbsolute(home)
			? path.join(home, '.constellation', 'credentials.json')
			: undefined;
	} catch {
		return undefined;
	}
}

function originOf(address: string | undefined): string | undefined {
	try {
		const { origin } = new URL(address ?? '');
		// Schemes without an origin all report the string 'null'
		return origin === 'null' ? undefined : origin;
	} catch {
		return undefined;
	}
}

/**
 * How messages name a custom address. The raw `apiUrl` can hold a password or
 * text aimed at the model, and even a host name can be long enough for that.
 */
function printableAddress(address: string): string {
	const origin = originOf(address);
	return origin && PRINTABLE_ORIGIN_PATTERN.test(origin)
		? origin
		: 'a custom address in constellation.json';
}

/**
 * Whether a key from the file may be sent to `address`. Only the default API
 * and the user's own CONSTELLATION_API_URL qualify, because a cloned project
 * can name any host in its constellation.json.
 */
export function acceptsFileKey(address: string): boolean {
	const origin = originOf(address);
	return (
		origin !== undefined &&
		(origin === originOf(DEFAULT_API_URL) ||
			origin === originOf(process.env.CONSTELLATION_API_URL))
	);
}

/**
 * Resolve the access key for requests to `apiUrl`. Reads the key file on every
 * call that needs it, so a file created after startup is picked up; call it
 * once per tool call, not per API request.
 */
export function resolveAccessKey(apiUrl: string): AccessKeyResolution {
	const custom = acceptsFileKey(apiUrl)
		? undefined
		: { customAddress: printableAddress(apiUrl) };

	const envKey = process.env.CONSTELLATION_ACCESS_KEY;
	if (envKey && !UNEXPANDED_PLACEHOLDER_PATTERN.test(envKey)) {
		return { key: envKey, source: 'env', ...custom };
	}

	return custom
		? { ...refuse(NOT_FOR_CUSTOM_ADDRESS), ...custom }
		: readAccessKeyFile();
}

/**
 * One-line, log-safe description of a resolution: its source, why the file was
 * refused, at most the last four characters of the key, and a custom address.
 */
export function describeAccessKey(resolution: AccessKeyResolution): string {
	const status = describeSource(resolution);
	return resolution.customAddress
		? `${status}. Custom address: this project sends requests to ${resolution.customAddress}`
		: status;
}

function describeSource({
	key,
	source,
	reason,
	customAddress,
}: AccessKeyResolution): string {
	if (source === 'file') {
		return `[OK] Access key file ${ACCESS_KEY_FILE_LABEL} ends in ${key.slice(-4)}`;
	}
	if (source === 'env') {
		return key.startsWith('ak:')
			? `[OK] CONSTELLATION_ACCESS_KEY ends in ${key.slice(-4)}`
			: "[INVALID] CONSTELLATION_ACCESS_KEY does not start with 'ak:'";
	}
	const fileStatus = reason
		? `${ACCESS_KEY_FILE_LABEL} was not used: ${reason}`
		: `${ACCESS_KEY_FILE_LABEL} does not exist`;
	// Saving a key file does not help where the file is not used
	const remedy = customAddress ? '' : '. Run: constellation auth';
	return `[MISSING] CONSTELLATION_ACCESS_KEY is not set, is empty or is an unexpanded placeholder, and ${fileStatus}${remedy}`;
}

function refuse(reason: string): AccessKeyResolution {
	return { key: '', source: 'none', reason };
}

function readAccessKeyFile(): AccessKeyResolution {
	const filePath = getAccessKeyFilePath();
	if (!filePath) return { key: '', source: 'none' };

	let fd: number | undefined;
	try {
		// lstat covers platforms without O_NOFOLLOW; the descriptor is checked
		// again below, so swapping the file in between gains nothing
		if (!fs.lstatSync(filePath).isFile()) return refuse(NOT_A_REGULAR_FILE);

		const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
		fd = fs.openSync(filePath, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);

		const refusal = checkKeyFileStats(fs.fstatSync(fd));
		if (refusal) return refuse(refusal);

		// One byte over the limit, in case the file grew after the size check
		const buffer = Buffer.alloc(MAX_ACCESS_KEY_FILE_BYTES + 1);
		const length = fs.readSync(fd, buffer, 0, buffer.length, 0);
		if (length > MAX_ACCESS_KEY_FILE_BYTES) return refuse(TOO_LARGE);

		return parseAccessKeyFile(buffer.toString('utf8', 0, length));
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		return code === 'ENOENT' || code === 'ENOTDIR'
			? { key: '', source: 'none' }
			: refuse(`it cannot be read (${code ?? 'unknown error'})`);
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
}

function checkKeyFileStats(stats: fs.Stats): string | undefined {
	if (!stats.isFile()) return NOT_A_REGULAR_FILE;
	if (stats.size > MAX_ACCESS_KEY_FILE_BYTES) return TOO_LARGE;
	// Windows relies on the user profile's default permissions
	if (process.platform === 'win32') return undefined;
	if (stats.uid !== process.getuid?.()) return 'it belongs to another user';
	if ((stats.mode & 0o077) !== 0) {
		return 'other users can access it (fix with: chmod 600)';
	}
	return undefined;
}

/**
 * Checked by hand rather than with Zod: this module is bundled into the
 * hardened worker, which is forked per execution and does not load Zod.
 */
function parseAccessKeyFile(content: string): AccessKeyResolution {
	let data: unknown;
	try {
		data = JSON.parse(content);
	} catch {
		// The parse error quotes the content, so it is not passed on
		return refuse('it is not valid JSON');
	}
	const { version, accessKey } = (data ?? {}) as Record<string, unknown>;
	if (version !== ACCESS_KEY_FILE_VERSION) {
		return refuse('its version is not supported');
	}
	if (typeof accessKey !== 'string' || !FILE_KEY_PATTERN.test(accessKey)) {
		return refuse('it does not hold a valid access key');
	}
	return { key: accessKey, source: 'file' };
}
