/** Constellation API address used when neither the project nor env names one. */
export const DEFAULT_API_URL = 'https://api.constellationdev.io';

/**
 * Documentation URL constants
 * Centralized to ensure consistency and easy updates
 */
export const DOCS_BASE_URL = 'https://docs.constellationdev.io';

export const DOCS_URLS = {
	root: DOCS_BASE_URL,
	auth: `${DOCS_BASE_URL}/auth`,
	authPermissions: `${DOCS_BASE_URL}/auth#permissions`,
	setup: `${DOCS_BASE_URL}/setup`,
	gettingStarted: `${DOCS_BASE_URL}/getting-started`,
	tools: `${DOCS_BASE_URL}/tools`,
} as const;
