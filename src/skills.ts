import type { SkillCatalog } from '@modelcontextprotocol/server/ext/skills';
import { STATIC_CACHE_HINT } from './server.js';

/**
 * Whether the command line turns skill serving on. It is off by default:
 * `--skills` turns it on, and `--no-skills` wins when both are given.
 */
export function areSkillsEnabled(args: readonly string[]): boolean {
	return args.includes('--skills') && !args.includes('--no-skills');
}

/**
 * Loads the agent skills under `root` once, for every server instance to
 * share. Skills are an extra, so problems are only logged: a broken skill is
 * left out, and `undefined` is returned when there is nothing to serve.
 */
export async function loadSkillCatalog(
	root: string,
): Promise<SkillCatalog | undefined> {
	try {
		// Imported here so that nothing loads this experimental entry point while
		// skills are off
		const { loadSkills } =
			await import('@modelcontextprotocol/server/ext/skills/node');
		const catalog = await loadSkills(root, {
			cacheHint: STATIC_CACHE_HINT,
			onWarning: ({ path, message }) =>
				console.error(`[CONSTELLATION] Skill problem in ${path}: ${message}`),
		});
		if (catalog.entries.length > 0) {
			console.error(`[CONSTELLATION] Serving ${catalog.entries.length} skills`);
			return catalog;
		}
		console.error(`[CONSTELLATION] No skills found in ${root}`);
	} catch (error) {
		console.error('[CONSTELLATION] Continuing without skills:', error);
	}
	return undefined;
}
