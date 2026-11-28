/**
 * Per-method type summaries for LLM-readable type access.
 *
 * Each summary is a compact TypeScript interface (~30-50 lines) that describes
 * the parameters and result types for a single API method. These are served
 * via the constellation://types/api/{methodName} resource, and all of them
 * together via constellation://types/api.
 *
 * Authoritative source: query-code-graph.definition.ts apiReference pseudocode shapes.
 */

/**
 * Maps each canonical API method name to its LLM-readable type summary.
 */
export const METHOD_SUMMARIES: Record<string, string> = {
	searchSymbols: `// === searchSymbols ===
// Find symbols (functions, classes, variables) by name or pattern
// Resource: constellation://types/api/searchSymbols

interface SearchSymbolsParams {
  query: string;                        // Name or pattern to search
  filterByKind?: SymbolKindCategory[];  // e.g., ['function', 'class', 'interface', 'variable']
  isExported?: boolean;                 // Only exported symbols
  filterByVisibility?: string[];        // Access modifiers, e.g., ['public', 'protected']
  filterByFile?: string;                // Only files matching this pattern (glob or regex)
  limit?: number;                       // Max rows per page (default 50, max 100)
  offset?: number;                      // Pagination offset
  includeUsageCount?: boolean;          // Include usage count per symbol
  includeDocumentation?: boolean;       // Include full documentation
}

interface SearchSymbolsResult {
  symbols: SymbolInfo[];
  pagination?: PaginationMetadata;
}

// SymbolInfo - key fields:
//   .id         - Unique symbol ID (use in getSymbolDetails, impactAnalysis, etc.)
//   .name       - Symbol name
//   .qualifiedName - Fully qualified name
//   .kind       - function | class | interface | variable | type | enum | ...
//   .filePath   - File containing the symbol
//   .line       - Line number
//   .column     - Column number (optional)
//   .isExported - Whether the symbol is exported
//   .signature  - Function/method signature (if applicable)
//   .usageCount - Number of usages (if includeUsageCount was true)
//   .complexity - { cyclomaticComplexity: number, complexityRisk: 'low'|'moderate'|'high'|'very_high' } (functions/methods only)

// PaginationMetadata:
//   .total      - Total matching items
//   .returned   - Items in this response
//   .hasMore    - Whether more results are available
//   .nextOffset - Offset for next page (if hasMore)
//   .currentOffset - Current offset`,

	getSymbolDetails: `// === getSymbolDetails ===
// Get detailed information about a specific symbol
// Resource: constellation://types/api/getSymbolDetails

interface GetSymbolDetailsParams {
  symbolId?: string;                    // Unique symbol ID (preferred, from searchSymbols)
  symbolName?: string;                  // Symbol name (use with filePath)
  filePath?: string;                    // File path (use with symbolName)
  includeReferences?: boolean;          // Include usage references
  includeRelationships?: boolean;       // Include call/inheritance relationships
  includeImpactScore?: boolean;         // Include risk/impact score
}
// Note: Provide either symbolId OR (symbolName + filePath)

interface GetSymbolDetailsResult {
  symbol: SymbolDetail;
  references?: SymbolReference[];
  relationships?: SymbolRelationships;
  impactScore?: ImpactScore;
}

// SymbolDetail - key fields:
//   .id, .name, .qualifiedName, .kind, .filePath, .line
//   .signature    - Function/method signature
//   .documentation - Docstring/doc comment (TypeScript-only for now)
//   .modifiers    - e.g., ['async', 'static']
//   .typeInfo     - Resolved type information, shape varies by kind (TypeScript-only for now)
//   .decorators   - e.g., ['@Injectable'] (TypeScript-only for now)
//   .members[]    - Methods/properties for class/interface symbols: { name, kind, signature?, visibility? } (TypeScript-only for now)
//   .parent       - { extends?: string[], implements?: string[] } for class/interface symbols (TypeScript-only for now)
//   .isDeprecated - Whether marked as deprecated
//   .complexity   - { cyclomaticComplexity: number, complexityRisk: 'low'|'moderate'|'high'|'very_high' } (functions/methods only)
// Note: signature, documentation, typeInfo, decorators, members, and parent are OMITTED
// (not present, not null) when unavailable for the symbol's kind or language.

// SymbolReference:
//   .filePath, .line, .usageType, .context, .aliasName

// SymbolRelationships:
//   .calls[]      - Functions this symbol calls
//   .calledBy[]   - Functions that call this symbol
//   .inheritsFrom[] - Parent classes/interfaces
//   .inheritedBy[]  - Child classes/interfaces
//   .children[]     - Nested symbols (methods, properties)

// ImpactScore:
//   .directUsage, .transitiveImpact, .riskScore, .riskLevel`,

	getDependencies: `// === getDependencies ===
// Get what a file depends on (imports)
// Resource: constellation://types/api/getDependencies

interface GetDependenciesParams {
  filePath: string;                     // File to analyze
  depth?: number;                       // Traversal depth (default: 1, grows EXPONENTIALLY)
  includePackages?: boolean;            // Include external package dependencies
  includeSymbols?: boolean;             // Include imported symbol names
  limit?: number;                       // Max dependencies per page (default 20, max 100)
  offset?: number;                      // Pagination offset (default 0)
}

interface GetDependenciesResult {
  file: string;
  directDependencies: FileDependency[];
  transitiveDependencies?: TransitiveDependency[];
  packages?: PackageDependency[];
}

// FileDependency:
//   .filePath        - Path of the dependency
//   .importedSymbols - Specific symbols imported (if includeSymbols)
//   .isDefault       - Whether it's a default import
//   .isNamespace     - Whether it's a namespace import

// TransitiveDependency:
//   .filePath  - Path of the transitive dependency
//   .distance  - How many hops away
//   .path[]    - Chain of files from source to this dependency

// PackageDependency:
//   .name, .version, .type`,

	getDependents: `// === getDependents ===
// Get what depends on a file (reverse imports)
// Resource: constellation://types/api/getDependents

interface GetDependentsParams {
  filePath: string;                     // File to analyze
  depth?: number;                       // Traversal depth (default: 1, grows EXPONENTIALLY)
  includeSymbols?: boolean;             // Include used symbol names
  includeImpactMetrics?: boolean;       // Include detailed metrics
  limit?: number;                       // Max dependents per page (default 20, max 100)
  offset?: number;                      // Pagination offset (default 0)
}

interface GetDependentsResult {
  file: string;
  directDependents: FileDependent[];
  transitiveDependents?: TransitiveDependent[];
  detailedMetrics?: DependentMetrics;
}

// FileDependent:
//   .filePath     - Path of the dependent file
//   .usedSymbols  - Specific symbols used (if includeSymbols)

// TransitiveDependent:
//   .filePath  - Path of the transitive dependent
//   .distance  - How many hops away
//   .path[]    - Chain of files from this file to the dependent

// DependentMetrics:
//   .byDepth: { [depth]: count }
//   .criticalPaths[][]  - Paths through heavily-used files
//   .mostImpactedFiles[]`,

	findCircularDependencies: `// === findCircularDependencies ===
// Find circular dependency cycles in the codebase
// Resource: constellation://types/api/findCircularDependencies

interface FindCircularDependenciesParams {
  filePath?: string;                    // Start from specific file (optional)
  minCycleLength?: number;              // Min cycle length to return (min: 2, max: 10)
  maxCycleLength?: number;              // Max cycle length to detect (min: 2, max: 10)
  limit?: number;                       // Max cycles per page (default 50, max 100)
  offset?: number;                      // Pagination offset (default 0)
  includeImpactScore?: boolean;         // Include impact scoring for each cycle
  includeConfidence?: boolean;          // Include confidence assessment
}

interface FindCircularDependenciesResult {
  cycles: DependencyCycle[];
}

// DependencyCycle:
//   .files[]   - Array of file paths forming the cycle (e.g., ["a.ts", "b.ts", "a.ts"])
//   .length    - Number of files in the cycle`,

	traceSymbolUsage: `// === traceSymbolUsage ===
// Find all usages of a symbol across the codebase (paginated)
// Resource: constellation://types/api/traceSymbolUsage

interface TraceSymbolUsageParams {
  symbolId?: string;                    // Unique symbol ID (preferred)
  symbolName?: string;                  // Symbol name (use with filePath)
  filePath?: string;                    // File path (use with symbolName)
  filterByUsageType?: string[];         // Kind of the referencing symbol, e.g., ['function', 'method', 'module']
  // Relationship types to include
  filterByRelationshipType?: ('REFERENCES' | 'CALLS' | 'IMPORTS' | 'INHERITS')[];
  includeTransitive?: boolean;          // Include indirect usages
  includeContext?: boolean;             // Include usage context (code snippets)
  excludeTests?: boolean;              // Exclude test files
  excludeGenerated?: boolean;           // Exclude generated files
  includeImportanceWeight?: boolean;    // Include importance weighting per usage
  limit?: number;                       // Max rows per page (default 50, max 100)
  offset?: number;                      // Page offset (default 0)
}
// Note: Provide either symbolId OR (symbolName + filePath)
//
// Pagination: directUsages is capped at \`limit\` (default 50). Rows are
// ordered by (filePath, line), so alphabetically-earlier files fill
// the page first — this is why later files can look "missing" on a
// truncated first page. When summary.pageInfo.hasMore is true, re-call
// with \`offset += limit\` to fetch the next page. summary.totalUsages,
// usagesByType, and filesAffected always describe the full result set.

interface TraceSymbolUsageResult {
  symbol: { name: string; kind: string; filePath: string; complexity?: ComplexityMetrics };
  directUsages: SymbolUsage[];
  transitiveUsages?: TransitiveUsage[];
  summary: {
    totalUsages: number;                // Population total (across all pages)
    usagesByType: Record<string, number>; // Counts per relationship type
    filesAffected: number;              // Distinct files in the full result
    transitiveImpact: number;           // transitiveUsages.length when requested, else 0
    pageInfo: {
      limit: number;                    // Echoes input limit
      offset: number;                   // Echoes input offset
      returned: number;                 // Rows actually in directUsages
      hasMore: boolean;                 // True when more rows beyond this page
    };
  };
}

// SymbolUsage - key fields:
//   .filePath          - File where symbol is used
//   .usageType         - How it's used (import, call, reference, etc.)
//   .relationshipType  - Relationship type
//   .line, .column     - Location (optional)
//   .enclosingSymbol   - { name, kind } of the containing symbol
//   .context           - Surrounding code context
//   .aliasName         - If imported under an alias
//   .isTest            - Whether in a test file
//   .importanceWeight  - Relative importance
//   .resolvedBy        - How the edge was resolved, strongest to weakest (optional; CALLS/REFERENCES only):
//                        lsp | receiver-type | interface-dispatch | import | lexical-scope | same-file | directory | exported-anywhere | name
//                        'name' / 'exported-anywhere' are name-match guesses; absent means not recorded, not weak
//   .source            - Edge producer: 'extractor' | 'lsp' (optional)

// TransitiveUsage:
//   .filePath, .distance, .chain[]

// ComplexityMetrics (on symbol, functions/methods only):
//   .cyclomaticComplexity - McCabe complexity score (1 = simplest)
//   .complexityRisk       - 'low' (1-10) | 'moderate' (11-20) | 'high' (21-50) | 'very_high' (51+)`,

	getCallGraph: `// === getCallGraph ===
// Get function call relationships (who calls whom)
// Resource: constellation://types/api/getCallGraph

interface GetCallGraphParams {
  symbolId?: string;                    // Unique symbol ID (preferred)
  symbolName?: string;                  // Symbol name (use with filePath)
  filePath?: string;                    // File path (use with symbolName)
  // Direction to traverse (default: 'both').
  // 'incoming' = who calls this symbol; 'outgoing' = what this symbol calls.
  // Deprecated aliases 'callers' / 'callees' still work for one release.
  direction?: 'incoming' | 'outgoing' | 'both';
  depth?: number;                       // Traversal depth
  excludeExternal?: boolean;            // Exclude external/package calls
  includeGraph?: boolean;               // Include the graph representation (result.graph)
  limit?: number;                       // Max call relationships per page (default 25, max 100)
  offset?: number;                      // Pagination offset (default 0)
}
// Note: Provide either symbolId OR (symbolName + filePath)
// Note: symbolId must resolve to a function or method — passing a class/interface/type returns a VALIDATION_ERROR.

interface GetCallGraphResult {
  root: CallGraphNode;
  callers?: CallGraphNode[];
  callees?: CallGraphNode[];
  graph?: GraphRepresentation;          // Only when includeGraph is true
}

// CallGraphNode:
//   .symbolId  - Symbol ID
//   .name      - Function/method name
//   .filePath  - File containing the symbol
//   .line      - Line number
//   .column    - Column number
//   .isAsync   - Whether the call is async (callees only)
//   .depth     - Distance from root
//   .complexity - { cyclomaticComplexity, complexityRisk } (optional, functions/methods)
//   .resolvedBy - How the edge between this node and its parent (the hop that reached it) was resolved
//                 (callers/callees only, optional),
//                 strongest to weakest: lsp | receiver-type | interface-dispatch | import | lexical-scope | same-file | directory | exported-anywhere | name
//                 'name' / 'exported-anywhere' are name-match guesses; absent means not recorded, not weak
//   .source     - Edge producer: 'extractor' | 'lsp' (callers/callees only, optional)

// GraphRepresentation:
//   .nodes[], .edges[]
//   .metadata - { nodeCount, edgeCount, ... } (optional)`,

	impactAnalysis: `// === impactAnalysis ===
// Analyze the impact of changing a symbol (blast radius, breaking change risk)
// Resource: constellation://types/api/impactAnalysis

interface ImpactAnalysisParams {
  symbolId?: string;                    // Unique symbol ID (preferred)
  qualifiedName?: string;               // Qualified name (alternative to symbolId)
  symbolName?: string;                  // Symbol name (use with filePath)
  filePath?: string;                    // File path (use with symbolName)
  depth?: number;                       // Analysis depth
  includeDirectDependents?: boolean;    // Include direct dependents (default true)
  includeTransitiveDependents?: boolean; // Include transitive dependents (default true)
  excludeTests?: boolean;              // Exclude test files from analysis
  excludeGenerated?: boolean;           // Exclude generated files (default true)
  analyzeBreakingChanges?: boolean;     // Include breaking change risk assessment
}
// Note: Provide either symbolId OR (symbolName + filePath)

interface ImpactAnalysisResult {
  symbol: SymbolInfo;
  directDependents?: DependentSymbol[];
  transitiveDependents?: DependentSymbol[];
  impactedFiles: ImpactedFile[];
  breakingChangeRisk?: BreakingChangeRisk;
  summary: ImpactSummary;
}

// SymbolInfo: .id, .name, .qualifiedName, .kind, .filePath, .line, .column, .isExported

// DependentSymbol:
//   .id, .name, .qualifiedName, .kind, .filePath, .line
//   .relationshipType  - How it depends on the target
//   .depth             - Distance from the target
//   .resolvedBy        - How the edge between this entry and its parent was resolved (optional; CALLS/REFERENCES only),
//                        strongest to weakest: lsp | receiver-type | interface-dispatch | import | lexical-scope | same-file | directory | exported-anywhere | name
//                        'name' / 'exported-anywhere' are name-match guesses; absent means not recorded, not weak
//   .source            - Edge producer: 'extractor' | 'lsp' (optional)

// ImpactedFile:
//   .filePath, .symbolCount, .isTest
//   .symbols[]  - [{ id, name, kind, line }]

// BreakingChangeRisk:
//   .riskLevel: 'low' | 'medium' | 'high' | 'critical'
//   .factors[]  - [{ factor, severity, description }]
//   .recommendations[]  - Suggested actions

// ImpactSummary:
//   .directDependentCount, .transitiveDependentCount
//   .impactedFileCount, .testFileCount, .productionFileCount, .maxDepth`,

	findOrphanedCode: `// === findOrphanedCode ===
// Find unused/dead code (exported but never imported)
// Resource: constellation://types/api/findOrphanedCode

interface FindOrphanedCodeParams {
  filePattern?: string;                 // Glob pattern to scope search (e.g., "src/**")
  filterByKind?: string[];              // Filter by symbol kind (e.g., ['function', 'class'])
  exportedOnly?: boolean;               // Only check exported symbols
  excludeTests?: boolean;               // Exclude test files (default: true)
  limit?: number;                       // Max symbols per page (default 50, max 100)
  offset?: number;                      // Pagination offset for orphanedSymbols
  includeConfidence?: boolean;          // Include confidence score
}

interface FindOrphanedCodeResult {
  orphanedSymbols: OrphanedSymbol[];    // Paginated by limit/offset
  orphanedFiles: OrphanedFile[];        // Server-capped, not user-paginated
  summary?: {
    totalOrphanedSymbols: number;        // Pre-pagination total
    totalOrphanedFiles: number;          // True total on the branch (may exceed orphanedFiles.length)
    potentialDeletions: number;          // Universe-scoped sum (not page-scoped)
    filesTruncated?: boolean;            // true when orphanedFiles was server-capped (more exist)
  };
  pagination?: {
    total: number;                       // Total orphaned symbols on the branch
    returned: number;                    // Symbols in this response
    hasMore: boolean;
    currentOffset?: number;              // Always populated in practice for paginated responses
    nextOffset?: number;                 // Present when hasMore is true
  };
}

// Empty case: when BOTH orphanedSymbols and orphanedFiles are empty,
// the response includes resultContext.reason ("no_matches" or
// "branch_not_indexed") so callers can distinguish "nothing found"
// from "branch not indexed yet".

// OrphanedSymbol:
//   .symbolId   - Symbol ID
//   .name       - Symbol name
//   .kind       - Symbol kind
//   .filePath   - File path
//   .isExported - Whether exported
//   .reason     - Why it's considered orphaned
//   .confidence - Confidence score (0-1)

// OrphanedFile:
//   .filePath    - File path
//   .reason      - Why it's considered orphaned
//   .lastUpdated - Last modification date
//   .confidence  - Confidence score (0-1)`,

	getArchitectureOverview: `// === getArchitectureOverview ===
// Get high-level project structure and metrics
// Resource: constellation://types/api/getArchitectureOverview

interface GetArchitectureOverviewParams {
  includeMetrics?: boolean;             // Include complexity/maintainability metrics
  includeModuleGraph?: boolean;         // Include module dependency graph
  includePackages?: boolean;            // Include external package info
}

interface GetArchitectureOverviewResult {
  metadata: ProjectMetadata;
  structure: ProjectStructure;
  dependencies: DependencyOverview;
  metrics?: QualityMetrics;
  moduleGraph?: ModuleGraph;
}

// ProjectMetadata:
//   .totalFiles, .totalLines
//   .primaryLanguage
//   .languages[]  - [{ language, fileCount, percentage }]
//   .frameworks[] - [{ name, version, confidence }]

// ProjectStructure:
//   .files    - { total, byType: { ".ts": count, ... }, byParadigm }
//   .symbols  - { total, byKind: { "function": count, ... }, exported, public } (named only; synthetic anonymous scopes excluded)
//   .modules  - { total, averageSize, largest }

// DependencyOverview:
//   .internal - { totalConnections, averagePerFile, mostConnectedFiles[] }
//   .external - { totalPackages, directDependencies, topPackages[] }

// QualityMetrics:
//   .complexity      - { average: number (mean CC across functions), high: number (count with CC > 20) }
//   .maintainability - { score, issues[] }
//   .testCoverage    - { percentage, testedFiles, totalFiles }

// ModuleGraph:
//   .nodes[] - [{ id, name, fileCount, type }]
//   .edges[] - [{ from, to, weight }]`,

	ping: `// === ping ===
// Verify authentication, configuration, and API connectivity
// Resource: constellation://types/api/ping

// No parameters required
// Call: await api.ping()

interface PingResult {
  pong: true;
}`,

	getCapabilities: `// === getCapabilities ===
// Check project indexing status and available features
// Resource: constellation://types/api/getCapabilities

interface GetCapabilitiesParams {
  // No required parameters - uses current project context
}

interface GetCapabilitiesResult {
  isIndexed: boolean;                   // Whether the project has been indexed
  indexedBranch?: string;               // Branch that was indexed (if indexed)
  lastIndexedAt?: string;               // ISO timestamp of last index
  supportedLanguages: string[];         // Languages detected in the project
  symbolCount: number;                  // Named symbols (synthetic anonymous scopes excluded)
  fileCount: number;                    // Total files in the graph
  availableFeatures: {                  // Which API methods have data to work with
    searchSymbols: boolean;
    impactAnalysis: boolean;
    callGraph: boolean;
    circularDependencies: boolean;
    orphanedCode: boolean;
    architectureOverview: boolean;
  };
  partialIndex?: {                      // Present only when the last index skipped work
    failedFileCount?: number;           // Files that failed to index
    pass3FileErrors?: number;           // Relationship-pass failures
    swallowedStepErrors?: number;       // Non-fatal steps that were skipped
  };
  limitations: string[];                // Warnings to consider, e.g., not indexed or partially indexed
}`,
};

/**
 * Resolves a method name to its canonical form if it exists.
 * Returns null if the name is not recognized.
 */
export function resolveMethodName(name: string): string | null {
	if (!name) return null;
	if (name in METHOD_SUMMARIES) return name;
	return null;
}
