/** Agent Plugins package: the shared skills as they are. */

const NAMES = [
	'architecture-overview',
	'constellation-get-started',
	'constellation-status',
	'constellation-troubleshooting',
	'dead-code',
	'dependency-analysis',
	'impact-analysis',
];

export default {
	skills: Object.fromEntries(NAMES.map((name) => [name, { from: name }])),
};
