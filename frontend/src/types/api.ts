/**
 * TypeScript types aligned with `contracts/openapi.yaml` (v0.1.0).
 *
 * Maintained by the frontend owner from the shared contract. Do not add
 * undocumented response keys; if a payload is missing, request a contract
 * change and update both sides together.
 */

// ---------------------------------------------------------------- primitives

export type ObjectId = string;
export type Timestamp = string;

export type ErrorCode =
  | "VALIDATION_ERROR"
  | "AUTH_REQUIRED"
  | "OAUTH_STATE_INVALID"
  | "GITHUB_TOKEN_ERROR"
  | "GITHUB_API_ERROR"
  | "GITHUB_APP_NOT_CONFIGURED"
  | "INSTALLATION_NOT_FOUND"
  | "REPOSITORY_ACCESS_DENIED"
  | "RATE_LIMITED"
  | "UPLOAD_INVALID"
  | "UPLOAD_TOO_LARGE"
  | "PROJECT_NOT_FOUND"
  | "SNAPSHOT_NOT_FOUND"
  | "ANALYSIS_NOT_FOUND"
  | "ANALYSIS_NOT_READY"
  | "DIFF_INVALID"
  | "COVERAGE_INVALID"
  | "SOURCE_FILE_NOT_FOUND"
  | "INDEX_NOT_FOUND"
  | "INDEX_NOT_READY"
  | "INDEX_ALREADY_RUNNING"
  | "AI_PROVIDER_NOT_CONFIGURED"
  | "AI_PROVIDER_UNAVAILABLE"
  | "VECTOR_STORE_UNAVAILABLE"
  | "CHAT_NOT_FOUND"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "CONFLICT"
  | "INTERNAL_ERROR";

/** Shared API error envelope (see `components.schemas.Error`). */
export interface ApiErrorBody {
  error: {
    code: ErrorCode | string;
    message: string;
    details?: Record<string, unknown>;
    request_id: string;
  };
}

// --------------------------------------------------------------------- auth

/** Safe current user object. Never contains GitHub tokens (AuthUser schema). */
export interface AuthUser {
  id: ObjectId;
  github_login: string;
  avatar_url?: string;
  created_at?: Timestamp;
}

/** `GET /api/v1/auth/me` response (SessionState schema). */
export interface SessionState {
  authenticated: boolean;
  user?: AuthUser;
}

// ---------------------------------------------------------------- pagination

export interface Pagination {
  page: number;
  per_page: number;
  total: number;
  total_pages?: number;
}

// -------------------------------------------------------------------- enums

/** `SourceProvider` schema. */
export type SourceProvider = "github" | "upload";

/** `AnalysisState` schema. */
export type AnalysisState =
  | "queued"
  | "running"
  | "completed"
  | "completed_with_warnings"
  | "failed";

/** `NodeKind` schema (module covers file/module granularity). */
export type NodeKind = "module" | "class" | "function" | "method";

// ------------------------------------------------------------------ github

/** `GitHubInstallation` schema — an installation accessible to the user. */
export interface GitHubInstallation {
  id: number;
  account_login: string;
  account_type: "user" | "organization";
  avatar_url?: string;
}

/** `RepositorySummary` schema. */
export interface RepositorySummary {
  id: number;
  full_name: string;
  visibility: "public" | "private";
  default_branch: string;
  owner?: string;
  description?: string | null;
  html_url?: string;
}

/** `GET /api/v1/github/installations` response. */
export interface GitHubInstallationList {
  items: GitHubInstallation[];
}

/** `PaginatedRepositories` schema. */
export interface PaginatedRepositories {
  items: RepositorySummary[];
  pagination: Pagination;
}

// ---------------------------------------------------------------- projects

/** `GitHubConnection` schema — recorded repository link of a project. */
export interface GitHubConnection {
  installation_id: number;
  repository_id: number;
  full_name: string;
  ref: string;
  connected_at: Timestamp;
  visibility?: "public" | "private";
}

/** `DiagnosticsSummary` schema — counts only. */
export interface DiagnosticsSummary {
  syntax_errors?: number;
  resolved_references?: number;
  unresolved_references?: number;
  ambiguous_references?: number;
  skipped_files?: number;
}

/** `AnalysisRun` schema — latest analysis state/summary of a project. */
export interface AnalysisRun {
  id: ObjectId;
  snapshot_id: ObjectId;
  state: AnalysisState;
  created_at: Timestamp;
  started_at?: Timestamp | null;
  finished_at?: Timestamp | null;
  flowlens_version?: string;
  graph_schema_version: string;
  python_file_count?: number;
  symbol_count?: number;
  edge_count?: number;
  diagnostics_summary?: DiagnosticsSummary;
  error_code?: ErrorCode | string | null;
}

/** `GitHubProvenance` schema — immutable source origin of a snapshot. */
export interface GitHubProvenance {
  repository_id: number;
  full_name: string;
  ref: string;
  commit_sha: string;
  imported_at: Timestamp;
}

/** `Snapshot` schema — immutable source snapshot. */
export interface Snapshot {
  id: ObjectId;
  project_id: ObjectId;
  provider: SourceProvider;
  created_at: Timestamp;
  content_hash: string;
  github_provenance?: GitHubProvenance | null;
  file_count?: number;
}

/** `Project` schema. */
export interface Project {
  id: ObjectId;
  name: string;
  source_provider: SourceProvider;
  created_at: Timestamp;
  updated_at: Timestamp;
  github_connection?: GitHubConnection | null;
  latest_snapshot?: Snapshot | null;
  latest_analysis?: AnalysisRun | null;
}

/** `PaginatedProjects` schema. */
export interface PaginatedProjects {
  items: Project[];
  pagination: Pagination;
}

/** `PaginatedSnapshots` schema. */
export interface PaginatedSnapshots {
  items: Snapshot[];
  pagination: Pagination;
}

// ----------------------------------------------------------------- symbols

/** `SourceLocation` schema — snapshot-relative source span. */
export interface SourceLocation {
  start_line: number;
  end_line: number;
  start_column?: number;
  end_column?: number;
}

/**
 * `Symbol` schema — a module/class/function/method record of an analysis.
 * (`Symbol` is shadowed in TS; the contract schema name is noted here.)
 */
export interface Symbol {
  id: string;
  kind: NodeKind;
  name: string;
  qualified_name: string;
  file_path: string;
  location?: SourceLocation;
  parent_id?: string | null;
}

/** `PaginatedSymbols` schema. */
export interface PaginatedSymbols {
  items: Symbol[];
  pagination: Pagination;
}

// ---------------------------------------------------------------- overview

/**
 * `OverviewHotspot` schema — a top-connectivity symbol. Highly connected
 * symbols are potential change-impact hotspots, not necessarily defective code.
 */
export interface OverviewHotspot {
  node_id: string;
  qualified_name: string;
  file_path: string;
  kind: NodeKind;
  in_degree: number;
  out_degree: number;
  total_degree: number;
}

/**
 * `OverviewModule` schema — cross-module dependency counts of one module
 * (internal relationships excluded).
 */
export interface OverviewModule {
  node_id: string;
  qualified_name: string;
  file_path: string;
  incoming: number;
  outgoing: number;
  total: number;
}

/**
 * `OverviewModuleEdge` schema — one aggregated cross-module dependency
 * relationship (module pair), with a per-kind breakdown.
 */
export interface OverviewModuleEdge {
  source_module_id: string;
  target_module_id: string;
  source_qualified_name: string;
  target_qualified_name: string;
  dependency_count: number;
  kinds: Partial<Record<EdgeKind, number>>;
}

/** `AnalysisOverview` schema — `GET /analyses/{analysis_id}/overview`. */
export interface AnalysisOverview {
  analysis_id: ObjectId;
  project: {
    name: string;
    provider: SourceProvider;
    repository?: string | null;
    ref?: string | null;
    commit_sha?: string | null;
  };
  summary: {
    files: number;
    modules: number;
    classes: number;
    functions: number;
    methods: number;
    /** Unique dependency edges; structural CONTAINS is never counted. */
    dependencies: number;
  };
  dependency_breakdown: {
    CALLS: number;
    IMPORTS: number;
    INHERITS: number;
    REFERENCES: number;
  };
  /** Exact resolver occurrence counters. */
  resolution: {
    resolved: number;
    unresolved: number;
    ambiguous: number;
  };
  /** Bounded to 10 entries. */
  hotspots: OverviewHotspot[];
  /** Bounded to 10 entries. */
  top_modules: OverviewModule[];
  module_edges: OverviewModuleEdge[];
  diagnostics: {
    syntax_errors: number;
    warnings: number;
  };
}

// -------------------------------------------------------------------- graph

/** `EdgeKind` schema. `CONTAINS` is structural, not a dependency. */
export type EdgeKind =
  | "CALLS"
  | "IMPORTS"
  | "INHERITS"
  | "REFERENCES"
  | "CONTAINS";

/** `ImpactDirection` schema (also the neighbor-expansion direction filter). */
export type ImpactDirection = "upstream" | "downstream" | "both";

/** `Confidence` schema — resolution confidence of an edge/evidence. */
export type Confidence = "high" | "medium" | "low";

/** `CoverageStatus` schema (unknown, never zero, when coverage is absent). */
export type CoverageStatus =
  | "covered"
  | "partially_covered"
  | "uncovered"
  | "unknown";

/** `view` query enum of `GET /api/v1/analyses/{analysis_id}/graph`. */
export type GraphView = "module" | "class" | "function";

/** `GraphNodeMetrics` schema — degrees and reachable counts. */
export interface GraphNodeMetrics {
  in_degree: number;
  out_degree: number;
  /** Reachable dependents count (optional in the contract). */
  upstream_reachable?: number;
  /** Reachable dependencies count (optional in the contract). */
  downstream_reachable?: number;
}

/** `GraphNode` schema — a Symbol plus optional metrics and coverage. */
export interface GraphNode extends Symbol {
  metrics?: GraphNodeMetrics;
  coverage_status?: CoverageStatus;
}

/** `EdgeEvidence` schema — where the edge was resolved in the source. */
export interface EdgeEvidence {
  file_path: string;
  line: number;
  column?: number;
  /** Source expression that produced the edge (bounded length). */
  expression?: string;
}

/** `GraphEdge` schema — typed, evidenced dependency edge. */
export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  confidence: Confidence;
  /** Resolver/strategy name that produced the edge. */
  resolver?: string;
  /** At least one evidence location per dependency edge. */
  evidence: EdgeEvidence[];
}

/** `GraphResponse` schema — bounded graph/neighbors payload. */
export interface GraphResponse {
  analysis_id: ObjectId;
  view: GraphView;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** True when server-side limits were hit. */
  truncated: boolean;
  total_nodes?: number;
  total_edges?: number;
  /** Unresolved/ambiguous references recorded in diagnostics. */
  unresolved_count?: number;
  /** Present only when the request scoped the graph with `focus_node_id`. */
  scope?: GraphScope;
}

/** `GraphResponse.scope` — identifies the focus of a scoped graph request. */
export interface GraphScope {
  focus_node_id: string;
  qualified_name: string;
  kind: NodeKind;
  file_path: string;
}

// ------------------------------------------------------------------ impact

/**
 * `CoverageSummary` schema — counts per coverage status. Absent until
 * Phase 7A attaches Coverage.py data; missing coverage is never zero.
 */
export interface CoverageSummary {
  covered: number;
  partially_covered: number;
  uncovered: number;
  unknown: number;
}

/** `RiskScore.factors[].key` enum — the versioned factor identities. */
export type RiskFactorKey =
  | "upstream_reachable_dependents"
  | "in_degree_centrality"
  | "downstream_breadth"
  | "public_entry_point"
  | "coverage_deficiency";

/**
 * `RiskScore.factors[]` schema. `weight` is the renormalized fraction
 * actually applied (the backend renormalizes to sum 1 over included
 * factors). Excluded factors carry `normalized_value: null`.
 */
export interface RiskFactor {
  key: RiskFactorKey;
  label: string;
  weight: number;
  raw_value?: number | null;
  /** Null when the factor was excluded (e.g. coverage before Phase 7A). */
  normalized_value: number | null;
  included: boolean;
  description?: string;
}

/** `RiskScore` schema — explainable, versioned, backend-computed only. */
export interface RiskScore {
  /** 0–100. A prioritization heuristic, never a failure probability. */
  score: number;
  version: string;
  coverage_included: boolean;
  factors: RiskFactor[];
  caveats?: string[];
}

/** `ImpactResult.targets[]` echo of a requested target. */
export interface ImpactTargetRef {
  node_id: string;
  qualified_name: string;
}

/**
 * `ImpactPathStep` schema — one complete hop of an impact path, built from
 * the stored representative edge evidence. Missing evidence stays null.
 */
export interface ImpactPathStep {
  source_id: string;
  source_name: string;
  target_id: string;
  target_name: string;
  kind?: EdgeKind | null;
  file_path?: string | null;
  line?: number | null;
  column?: number | null;
  expression?: string | null;
  confidence?: Confidence | string | null;
  resolver?: string | null;
}

/**
 * `ImpactNode.paths[]` — ordered edge IDs (graph highlighting) plus the
 * complete step evidence of each hop (independent of loaded graph edges).
 */
export interface ImpactPath {
  edges: string[];
  steps?: ImpactPathStep[];
}

/** `ImpactNode` schema — one impacted symbol with per-target attribution. */
export interface ImpactNode {
  node_id: string;
  kind: NodeKind;
  qualified_name: string;
  /** Direct (hop distance 1) vs transitive. */
  direct: boolean;
  min_hops: number;
  /** At most one representative path per orientation (bounded payload). */
  paths?: ImpactPath[];
  attributed_to: string[];
}

/** `ImpactRequest` schema for `POST /analyses/{analysis_id}/impact`. */
export interface ImpactRequest {
  /** 1–10 target symbol/node IDs. */
  target_ids: string[];
  direction: ImpactDirection;
  /** 1–10; contract default 3. */
  max_depth?: number;
}

/** `ImpactResult` schema — the complete impact simulation response. */
export interface ImpactResult {
  analysis_id: ObjectId;
  targets: ImpactTargetRef[];
  direction: ImpactDirection;
  max_depth?: number;
  impacted: ImpactNode[];
  truncated?: boolean;
  risk: RiskScore;
  warnings: string[];
  coverage_summary?: CoverageSummary | null;
}

// -------------------------------------------------------------------- diff

/** File/symbol change kind of `ChangedSymbol`/`DiffFile.change_type`. */
export type DiffChangeType = "added" | "modified" | "deleted";

/**
 * `ChangedSymbol` schema — a snapshot symbol touched by the diff, mapped
 * via the snapshot's recorded source locations.
 */
export interface ChangedSymbol {
  symbol_id: string;
  qualified_name: string;
  change_type: DiffChangeType;
}

/**
 * `DiffFile` schema — one changed file with its mapped symbols and the
 * honestly-reported unmapped remainder (e.g. module-level changes).
 */
export interface DiffFile {
  path: string;
  change_type: DiffChangeType;
  changed_line_count: number;
  mapped_symbols?: ChangedSymbol[];
  unmapped_line_count?: number;
  unmapped_reason?: string;
}

/** `DiffResult` schema — `POST /analyses/{analysis_id}/diff` response. */
export interface DiffResult {
  analysis_id: ObjectId;
  files: DiffFile[];
  combined_impact: ImpactResult;
  warnings: string[];
}

// ---------------------------------------------------------------- coverage

/**
 * `CoverageResult` schema — `POST /analyses/{analysis_id}/coverage`
 * response. Only summary counts plus unmatched-file count and warnings;
 * per-symbol status arrives on graph nodes via `coverage_status`.
 */
export interface CoverageResult {
  analysis_id: ObjectId;
  summary: CoverageSummary;
  /** Coverage files that could not be matched to snapshot paths. */
  unmatched_file_count?: number;
  warnings: string[];
}

// ----------------------------------------------------------------- reports

/** `ReportFormat` schema. */
export type ReportFormat = "markdown";

/**
 * Optional request body of `POST /analyses/{analysis_id}/reports` — scopes
 * the generated report to specific impact targets.
 */
export interface ReportRequest {
  target_ids?: string[];
  direction?: ImpactDirection;
  /** 1–10. */
  max_depth?: number;
}

/** `ReportInfo` schema — metadata of a generated report. */
export interface ReportInfo {
  id: ObjectId;
  analysis_id: ObjectId;
  format: ReportFormat;
  created_at: Timestamp;
  /** Download filename for the report. */
  filename: string;
}

// ------------------------------------------------------------ source preview

/** `SourcePreview.lines[]` schema — one source line of the preview. */
export interface SourceLine {
  line_number: number;
  content: string;
}

/**
 * `SourcePreview` schema — bounded, read-only source evidence from the
 * stored snapshot (`GET /analyses/{analysis_id}/source`).
 */
export interface SourcePreview {
  analysis_id: ObjectId;
  /** Snapshot-relative path; server storage paths never appear here. */
  file_path: string;
  start_line: number;
  end_line: number;
  total_lines: number;
  highlight_lines: number[];
  /** At most 200 lines per response. */
  lines: SourceLine[];
}

// ------------------------------------------------------------- Ask FlowLens

/** `RepositoryIndex.status` — indexing lifecycle for one analysis. */
export type RepositoryIndexStatus =
  | "not_indexed"
  | "queued"
  | "running"
  | "ready"
  | "failed"
  | "retry";

/**
 * `RepositoryIndex` schema — indexing state, counters, and progress for one
 * analysis (`GET/POST /projects/{project_id}/analyses/{analysis_id}/assistant/index`).
 */
export interface RepositoryIndex {
  status: RepositoryIndexStatus;
  project_id?: ObjectId;
  snapshot_id?: ObjectId;
  analysis_id?: ObjectId;
  embedding_model?: string;
  embedding_dimension?: number;
  total_files?: number;
  processed_files?: number;
  total_chunks?: number;
  embedded_chunks?: number;
  failed_chunks?: number;
  error_message?: string | null;
  started_at?: Timestamp | null;
  finished_at?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

/** `Citation` schema — one grounded source reference attached to an answer. */
export interface Citation {
  file_path: string;
  start_line: number;
  end_line: number;
  symbol_id?: string | null;
  symbol_name?: string | null;
  analysis_id?: ObjectId | null;
  evidence_type?: string;
}

/** `ToolActivity` schema — safe per-tool execution record (no raw payloads). */
export interface ToolActivity {
  tool: string;
  status: "ok" | "error";
  summary?: string;
  duration_ms?: number;
}

/** `AssistantChat` schema — one conversation scoped to user + project + analysis. */
export interface AssistantChat {
  id: ObjectId;
  user_id?: ObjectId;
  project_id: ObjectId;
  analysis_id: ObjectId;
  title: string;
  created_at?: Timestamp;
  updated_at?: Timestamp;
}

/** `AssistantMessage` schema — one user/assistant message with citations. */
export interface AssistantMessage {
  id: ObjectId;
  chat_id: ObjectId;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  tool_metadata: ToolActivity[];
  created_at?: Timestamp;
}

/** SSE event payload union streamed by the send-message endpoint. */
export type AssistantStreamEvent =
  | { event: "status"; data: { message: string } }
  | { event: "tool_start"; data: { tool: string; label: string } }
  | { event: "tool_result"; data: { tool: string; status: string; ok: boolean } }
  | { event: "token"; data: { text: string } }
  | { event: "citations"; data: { citations: Citation[] } }
  | { event: "done"; data: { answer: string; tool_metadata: ToolActivity[] } }
  | { event: "error"; data: { message: string } };
