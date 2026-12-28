import type { AdapterStatus, FailureKind } from "./resilience.ts";

// Krampus ledger v3 — the single source of truth for ledger.json.
// Mirrors docs/control-room-spec.md §3-3 (krampus.ledger.v3) field for field.

export type RuleId = "N1" | "N2" | "N3" | "N4" | "P1" | "P2" | "P3" | "P4";
export type Kind = "naughty" | "nice";
export type ItemStatus = "open" | "forgiven";
export type ExclusionCode =
  | "closed_wontfix"
  | "closed_duplicate"
  | "closed_by_author"
  | "bot_authored"
  | "fork_repo"
  | "archived_repo"
  | "private_or_forbidden"
  | "below_threshold"
  | "window_outside"
  | "already_forgiven"
  | "generated_or_vendored"
  | "no_permalink"
  | "draft_pr";
export type AnchorType = "same_repo_file" | "same_repo_keyword" | "same_repo_score";
export type RepeatOutcome = "rejected_weak" | "no_match" | "rejected_other_repo";
export type PineconeStep =
  | "indexes.list"
  | "indexes.create"
  | "documents.upsert"
  | "documents.search"
  | "documents.upsert.forgive"
  | "vectors.indexes.list"
  | "vectors.indexes.create"
  | "vectors.upsert"
  | "vectors.query";

export interface Ledger {
  schema: "krampus.ledger.v3";
  ledger_version: number;
  generated_at: string;
  run: RunLog;
  ruleset: { version: string };
  receipt: Receipt;
  items: LedgerItem[];
  excluded: ExcludedCandidate[];
  forgiveness_log: ForgivenessEntry[];
  resurrection: ResurrectionPlan | null;
  self_verification: SelfVerification;
  pinecone_calls: PineconeCall[];
  checkpoints: Checkpoint[];
}

export interface RunLog {
  adapters?: AdapterStatus[];
  /** Call ids recorded by this run — SV6 and P5 grade only these; older calls are history. */
  call_ids?: string[];
  /** Live repository scope: public repos returned vs the activity-fetch cap. */
  repo_scope?: { returned: number; audited: number; cap: number };
  id: string;
  trigger: "automation" | "manual" | "forgive";
  sprite: string;
  started_at: string;
  finished_at: string;
  duration_ms: number;
  steps: { name: string; ms: number; ok: boolean }[];
  next_run_at: string | null;
}

export interface Receipt {
  id: string;
  issued_at: string;
  hash: string;
  counts: { naughty: number; nice: number; excluded: number; forgiven: number; repeat_offenders: number };
  repeat_badge: { item_id: string; count: number; label: string } | null;
  top_evidence: string[];
}

export interface LedgerItem {
  id: string;
  kind: Kind;
  rule_id: RuleId;
  repo: string;
  title: string;
  evidence: {
    url: string;
    anchor: { path: string; line: number } | null;
    created_at: string;
    last_activity_at: string;
    age_days: number;
  };
  rule_check: {
    predicate: string;
    observed: Record<string, string | number | boolean>;
    threshold: Record<string, string | number>;
    passed: boolean;
  };
  verdict_reason: string;
  weight: number;
  repeat: RepeatResult;
  status: ItemStatus;
  forgiven: { at: string; checkpoint_id: string; count: number } | null;
  evidence_verified: { checked_at: string; http_status: number } | null;
}

export interface RepeatResult {
  count: number;
  years: number[];
  badge: boolean;
  matches: RepeatMatch[];
  considered: RepeatConsidered[];
}

export interface RepeatMatch {
  namespace: string;
  doc_id: string;
  title: string;
  score: number;
  anchor: AnchorType;
  call_id: string;
  evidence_url: string;
}

export interface RepeatConsidered {
  namespace: string;
  best_doc_id: string | null;
  best_score: number | null;
  outcome: RepeatOutcome;
  reason: string;
}

export interface ExcludedCandidate {
  id: string;
  source: { repo: string; type: "pr" | "issue" | "commit" | "repo"; url: string; title: string };
  code: ExclusionCode;
  rule_id: string;
  reason: string;
  decided_at: string;
}

export interface SelfVerification {
  computed_at: string;
  checks: SelfCheck[];
  passed: number;
  total: number;
  headline: string;
}

export type SelfCheckId = "SV1" | "SV2" | "SV3" | "SV4" | "SV5" | "SV6" | "SV7" | "SV8";

export interface SelfCheck {
  id: SelfCheckId;
  name: string;
  method: string;
  numerator?: number;
  denominator?: number;
  threshold: string;
  passed: boolean;
  detail: string;
}

export interface PineconeCall {
  call_id: string;
  at: string;
  step: PineconeStep;
  method: "GET" | "POST";
  path: string;
  gateway: string;
  api_version: string;
  request_digest: {
    namespace?: string;
    documents?: number;
    query?: string;
    score_by?: ("text" | "embed" | "dense_vector" | "sparse_embed")[];
    fusion?: "rrf";
    top_k?: number;
    filter?: Record<string, unknown>;
  };
  http_status: number;
  attempts?: number;
  retries?: number;
  failure_kind?: FailureKind;
  latency_ms: number;
  response_digest: {
    upserted_count?: number;
    embed_total_tokens?: number;
    match_count?: number;
    top?: { _id: string; _score: number }[];
  };
  evidence_file: string;
}

export interface Checkpoint {
  checkpoint_id: string;
  at: string;
  kind: "pre-run" | "pre-forgive" | "undo-forgive";
  ledger_version_before: number;
  ledger_sha256_before: string;
  ledger_version_after: number;
  ledger_sha256_after: string;
  restorable_by: string;
}

export interface ForgivenessEntry {
  id: string;
  item_id: string;
  at: string;
  ledger_version_before: number;
  ledger_version_after: number;
  before_hash: string;
  after_hash: string;
  checkpoint_id: string;
  pinecone_call_id: string;
  note: string;
}

export interface ResurrectionPlan {
  /** "archive" when the item is 2+ years past its rule's line (archiving is the sane plan). */
  kind?: "revive" | "archive";
  item_id: string;
  score: number;
  score_formula: string;
  why: string;
  cited_doc_ids: string[];
  steps: { order: 1 | 2 | 3; minutes: 30; title: string; detail: string }[];
  issue_draft: { title: string; body: string; created: false };
}

// ---------------------------------------------------------------------------
// Pinecone documents API (X-Pinecone-Api-Version: 2026-10) payloads
// ---------------------------------------------------------------------------

export interface PineconeDocument {
  _id: string;
  title: string;
  body: string;
  repo: string;
  year: number;
  kind: Kind;
  rule_id: string;
  evidence_url: string;
  hash: string;
  status: ItemStatus;
  forgiven_count: number;
  anchor_path: string | null;
}

export interface DocumentSearchRequest {
  score_by: { type: "text" | "embed"; fields: string[]; query: string }[];
  fusion: { type: "rrf"; include_scores: true };
  top_k: number;
  filter: { repo: { $eq: string } };
  include_fields: string[];
}

export interface SearchMatch {
  _id: string;
  _score: number;
  /** Raw RRF clause ranks from the live 2026-10 response (`_clauses`), when present. */
  clauses?: { rank: number; score: number }[];
  fields: {
    title?: string;
    repo?: string;
    year?: number;
    rule_id?: string;
    evidence_url?: string;
    anchor_path?: string | null;
  };
}

export interface VectorRecord {
  id: string;
  values: number[];
  metadata: Record<string, string | number | boolean | null>;
}

// ---------------------------------------------------------------------------
// GitHub snapshot — the public activity the audit reads (fixture or connector)
// ---------------------------------------------------------------------------

export interface GhRepo {
  repo: string;
  url: string;
  fork: boolean;
  archived: boolean;
  archived_at: string | null;
  created_at: string;
  pushed_at: string;
}

export type GhClosedReason = "not_planned" | "duplicate" | "by_author" | "completed" | null;

export interface GhPull {
  repo: string;
  number: number;
  title: string;
  url: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  author: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  merged_at: string | null;
  closed_reason: GhClosedReason;
  duplicate_of: number | null;
}

export interface GhIssue {
  repo: string;
  number: number;
  title: string;
  url: string;
  state: "open" | "closed";
  author: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  closed_reason: GhClosedReason;
  duplicate_of: number | null;
}

export interface GhCommit {
  repo: string;
  sha: string;
  url: string;
  message: string;
  author: string;
  committed_at: string;
  todo: { keyword: "TODO" | "FIXME" | "HACK"; path: string; line: number } | null;
}

export interface GhForbidden {
  repo: string;
  type: "pr" | "issue" | "commit" | "repo";
  url: string;
  title: string;
  status: number;
}

export interface GitHubSnapshot {
  fetched_at: string;
  user: { login: string };
  repos: GhRepo[];
  pulls: GhPull[];
  issues: GhIssue[];
  commits: GhCommit[];
  forbidden: GhForbidden[];
  /** Set by the live GitHub adapter: repos returned and the activity-fetch cap. */
  repo_scope?: { returned: number; audited: number; cap: number };
  warnings?: string[];
  /** Mock link checker only: evidence url -> HTTP status. Missing means 200. */
  link_status?: Record<string, number>;
}
