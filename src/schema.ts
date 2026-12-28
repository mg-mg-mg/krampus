// Runtime validation of ledger.json (krampus.ledger.v3) with zod.
// Types in types.ts are the compile-time SSOT; this schema guards what is loaded from disk.

import { z } from "zod";
import type { Ledger } from "./types.ts";

const ruleIdSchema = z.enum(["N1", "N2", "N3", "N4", "P1", "P2", "P3", "P4"]);
const scalarSchema = z.union([z.string(), z.number(), z.boolean()]);
const numberOrString = z.union([z.string(), z.number()]);

const repeatMatchSchema = z.object({
  namespace: z.string(),
  doc_id: z.string(),
  title: z.string(),
  score: z.number(),
  anchor: z.enum(["same_repo_file", "same_repo_keyword", "same_repo_score"]),
  call_id: z.string(),
  evidence_url: z.string(),
});

const repeatConsideredSchema = z.object({
  namespace: z.string(),
  best_doc_id: z.string().nullable(),
  best_score: z.number().nullable(),
  outcome: z.enum(["rejected_weak", "no_match", "rejected_other_repo"]),
  reason: z.string(),
});

const repeatSchema = z.object({
  count: z.number(),
  years: z.array(z.number()),
  badge: z.boolean(),
  matches: z.array(repeatMatchSchema),
  considered: z.array(repeatConsideredSchema),
});

const itemSchema = z.object({
  id: z.string(),
  kind: z.enum(["naughty", "nice"]),
  rule_id: ruleIdSchema,
  repo: z.string(),
  title: z.string(),
  evidence: z.object({
    url: z.string(),
    anchor: z.object({ path: z.string(), line: z.number() }).nullable(),
    created_at: z.string(),
    last_activity_at: z.string(),
    age_days: z.number(),
  }),
  rule_check: z.object({
    predicate: z.string(),
    observed: z.record(z.string(), scalarSchema),
    threshold: z.record(z.string(), numberOrString),
    passed: z.boolean(),
  }),
  verdict_reason: z.string(),
  weight: z.number(),
  repeat: repeatSchema,
  status: z.enum(["open", "forgiven"]),
  forgiven: z.object({ at: z.string(), checkpoint_id: z.string(), count: z.number() }).nullable(),
  evidence_verified: z.object({ checked_at: z.string(), http_status: z.number() }).nullable(),
});

const excludedSchema = z.object({
  id: z.string(),
  source: z.object({
    repo: z.string(),
    type: z.enum(["pr", "issue", "commit", "repo"]),
    url: z.string(),
    title: z.string(),
  }),
  code: z.enum([
    "closed_wontfix",
    "closed_duplicate",
    "closed_by_author",
    "bot_authored",
    "fork_repo",
    "archived_repo",
    "private_or_forbidden",
    "below_threshold",
    "window_outside",
    "already_forgiven",
    "generated_or_vendored",
    "no_permalink",
    "draft_pr",
  ]),
  rule_id: z.string(),
  reason: z.string(),
  decided_at: z.string(),
});

const selfCheckSchema = z.object({
  id: z.enum(["SV1", "SV2", "SV3", "SV4", "SV5", "SV6", "SV7", "SV8"]),
  name: z.string(),
  method: z.string(),
  numerator: z.number().optional(),
  denominator: z.number().optional(),
  threshold: z.string(),
  passed: z.boolean(),
  detail: z.string(),
});

const pineconeCallSchema = z.object({
  call_id: z.string(),
  at: z.string(),
  step: z.enum([
    "indexes.list",
    "indexes.create",
    "documents.upsert",
    "documents.search",
    "documents.upsert.forgive",
    "vectors.indexes.list",
    "vectors.indexes.create",
    "vectors.upsert",
    "vectors.query",
  ]),
  method: z.enum(["GET", "POST"]),
  path: z.string(),
  gateway: z.string(),
  api_version: z.string(),
  request_digest: z.object({
    namespace: z.string().optional(),
    documents: z.number().optional(),
    query: z.string().optional(),
    score_by: z.array(z.enum(["text", "embed", "dense_vector", "sparse_embed"])).optional(),
    fusion: z.literal("rrf").optional(),
    top_k: z.number().optional(),
    filter: z.record(z.string(), z.unknown()).optional(),
  }),
  http_status: z.number(),
  attempts: z.int().positive().optional(),
  retries: z.int().nonnegative().optional(),
  failure_kind: z
    .enum([
      "ok",
      "rate_limited",
      "unauthorized",
      "forbidden",
      "not_found",
      "server_error",
      "timeout",
      "network",
      "invalid_response",
    ])
    .optional(),
  latency_ms: z.number(),
  response_digest: z.object({
    upserted_count: z.number().optional(),
    embed_total_tokens: z.number().optional(),
    match_count: z.number().optional(),
    top: z.array(z.object({ _id: z.string(), _score: z.number() })).optional(),
  }),
  evidence_file: z.string(),
});

const checkpointSchema = z.object({
  checkpoint_id: z.string(),
  at: z.string(),
  kind: z.enum(["pre-run", "pre-forgive", "undo-forgive"]),
  ledger_version_before: z.number(),
  ledger_sha256_before: z.string(),
  ledger_version_after: z.number(),
  ledger_sha256_after: z.string(),
  restorable_by: z.string(),
});

const forgivenessEntrySchema = z.object({
  id: z.string(),
  item_id: z.string(),
  at: z.string(),
  ledger_version_before: z.number(),
  ledger_version_after: z.number(),
  before_hash: z.string(),
  after_hash: z.string(),
  checkpoint_id: z.string(),
  pinecone_call_id: z.string(),
  note: z.string(),
});

const resurrectionSchema = z.object({
  kind: z.enum(["revive", "archive"]).optional(),
  item_id: z.string(),
  score: z.number(),
  score_formula: z.string(),
  why: z.string(),
  cited_doc_ids: z.array(z.string()),
  steps: z.array(
    z.object({
      order: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      minutes: z.literal(30),
      title: z.string(),
      detail: z.string(),
    }),
  ),
  issue_draft: z.object({ title: z.string(), body: z.string(), created: z.literal(false) }),
});

export const ledgerSchema = z.object({
  schema: z.literal("krampus.ledger.v3"),
  ledger_version: z.number(),
  generated_at: z.string(),
  run: z.object({
    adapters: z
      .array(
        z.object({
          provider: z.enum(["github", "pinecone"]),
          state: z.enum(["ok", "degraded", "failed"]),
          transport: z.string(),
          requests: z.int().nonnegative(),
          retries: z.int().nonnegative(),
          failures: z.int().nonnegative(),
          last_status: z.number().nullable(),
          last_error: z.string().nullable(),
          rate_limit_remaining: z.number().nullable(),
          note: z.string(),
        }),
      )
      .optional(),
    call_ids: z.array(z.string()).optional(),
    repo_scope: z.object({ returned: z.number(), audited: z.number(), cap: z.number() }).optional(),
    id: z.string(),
    trigger: z.enum(["automation", "manual", "forgive"]),
    sprite: z.string(),
    started_at: z.string(),
    finished_at: z.string(),
    duration_ms: z.number(),
    steps: z.array(z.object({ name: z.string(), ms: z.number(), ok: z.boolean() })),
    next_run_at: z.string().nullable(),
  }),
  ruleset: z.object({ version: z.string() }),
  receipt: z.object({
    id: z.string(),
    issued_at: z.string(),
    hash: z.string(),
    counts: z.object({
      naughty: z.number(),
      nice: z.number(),
      excluded: z.number(),
      forgiven: z.number(),
      repeat_offenders: z.number(),
    }),
    repeat_badge: z.object({ item_id: z.string(), count: z.number(), label: z.string() }).nullable(),
    top_evidence: z.array(z.string()),
  }),
  items: z.array(itemSchema),
  excluded: z.array(excludedSchema),
  forgiveness_log: z.array(forgivenessEntrySchema),
  resurrection: resurrectionSchema.nullable(),
  self_verification: z.object({
    computed_at: z.string(),
    checks: z.array(selfCheckSchema),
    passed: z.number(),
    total: z.number(),
    headline: z.string(),
  }),
  pinecone_calls: z.array(pineconeCallSchema),
  checkpoints: z.array(checkpointSchema),
});

/** Validates and returns the ledger (throws with a readable list of problems). */
export function parseLedger(input: unknown): Ledger {
  const result = ledgerSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`ledger.json is not krampus.ledger.v3 — ${issues}`);
  }
  return input as Ledger;
}
