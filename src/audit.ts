// The nightly audit: checkpoint -> GitHub audit -> ledger -> Pinecone upsert -> Repeat Offender search
// -> self-grade -> render. One run = one ledger.json (krampus.ledger.v3) + one Control Room page.

import { join } from "node:path";
import type {
  Checkpoint,
  ExcludedCandidate,
  GitHubSnapshot,
  Ledger,
  LedgerItem,
  PineconeDocument,
  Receipt,
  RunLog,
  SelfVerification,
} from "./types.ts";
import { ledgerContentSha256, receiptHashOf } from "./canonical.ts";
import { classifyPastYear, classifySnapshot, PAST_YEARS, sourceTypeOfId } from "./rules.ts";
import { buildSearchRequest, evaluateRepeat, type YearSearchOutcome } from "./repeat.ts";
import { applyWeights, selectResurrection } from "./resurrection.ts";
import { computeSelfVerification } from "./self-grade.ts";
import { renderControlRoom } from "./render.ts";
import { toPineconeDocument } from "./documents.ts";
import { kstDate, nextNightlyRun, runIdFor } from "./time.ts";
import type { AdapterStatus } from "./resilience.ts";
import type { PineconeApi } from "./pinecone-api.ts";
import type { CallRecorder } from "./recorder.ts";
import type { OtelLogger } from "./logger.ts";
import {
  copyEvidenceToPublic,
  ensureKrampusDirs,
  krampusPaths,
  readLedgerFile,
  uniqueCheckpointId,
  writeCheckpointSnapshot,
  writeHtmlFile,
  writeLedgerFile,
  type CheckpointMeta,
} from "./store.ts";

export const RULESET_VERSION = "2026.12.1";

export interface AuditRuntime {
  adapterStatus?: () => AdapterStatus[];
  mode: "mock" | "sprite";
  /** "krampus-1" on a Sprite; "mock-local" for fixture runs (renders the MOCK banner). */
  sprite: string;
  now: () => Date;
  loadSnapshot: () => Promise<GitHubSnapshot>;
  checkLink: (url: string) => Promise<number>;
  pinecone: PineconeApi;
  recorder: CallRecorder;
  logger: OtelLogger;
}

export interface AuditOptions {
  root: string;
  trigger: "automation" | "manual";
  explain: boolean;
  verify: boolean;
}

export interface AuditResult {
  ledger: Ledger;
  ledgerPath: string;
  htmlPath: string;
  html: string;
  versionChanged: boolean;
  previousVersion: number | null;
}

const PLACEHOLDER_SELF_VERIFICATION: SelfVerification = {
  computed_at: "",
  checks: [],
  passed: 0,
  total: 8,
  headline: "SELF-GRADE 0/8 — FAIL",
};

function emptyRepeatFor(auditYear: number): LedgerItem["repeat"] {
  return { count: 1, years: [auditYear], badge: false, matches: [], considered: [] };
}

/** Exported for tests that need a version bump check. */
export { emptyRepeatFor };

export function buildReceipt(
  ledgerVersion: number,
  items: LedgerItem[],
  excluded: ExcludedCandidate[],
  issuedAt: Date,
): Receipt {
  const naughty = items.filter((item) => item.kind === "naughty");
  const naughtyOpen = naughty.filter((item) => item.status === "open");
  const nice = items.filter((item) => item.kind === "nice");
  const forgiven = items.filter((item) => item.status === "forgiven");
  // The badge is the year's worst repeat offender — forgiving an item does not erase the record.
  const badgeItems = naughty.filter((item) => item.repeat.badge);
  const topBadge = [...badgeItems].sort((left, right) => {
    if (right.repeat.count !== left.repeat.count) return right.repeat.count - left.repeat.count;
    return left.id < right.id ? -1 : 1;
  })[0];
  const repeatBadge =
    topBadge === undefined
      ? null
      : { item_id: topBadge.id, count: topBadge.repeat.count, label: `REPEAT OFFENDER ×${topBadge.repeat.count}` };

  const ranked = [...naughty].sort((left, right) => {
    if (right.weight !== left.weight) return right.weight - left.weight;
    if (right.repeat.count !== left.repeat.count) return right.repeat.count - left.repeat.count;
    return left.id < right.id ? -1 : 1;
  });
  const topEvidence: string[] = [];
  for (const item of ranked) {
    if (topEvidence.length >= 3) break;
    if (!topEvidence.includes(item.id)) topEvidence.push(item.id);
  }
  for (const item of nice) {
    if (topEvidence.length >= 3) break;
    if (!topEvidence.includes(item.id)) topEvidence.push(item.id);
  }

  return {
    id: `receipt-${kstDate(issuedAt.toISOString())}`,
    issued_at: issuedAt.toISOString(),
    hash: receiptHashOf(ledgerVersion, items, excluded),
    counts: {
      naughty: naughtyOpen.length,
      nice: nice.length,
      excluded: excluded.length,
      forgiven: forgiven.length,
      repeat_offenders: badgeItems.length,
    },
    repeat_badge: repeatBadge,
    top_evidence: topEvidence,
  };
}

/** Loads forgiveness state from the previous ledger and records X10 for each carried item. */
export function carryForgiveness(
  items: LedgerItem[],
  excluded: ExcludedCandidate[],
  previous: Ledger | null,
  now: Date,
): void {
  if (previous === null) return;
  const forgiven = new Map<string, LedgerItem>();
  for (const item of previous.items) {
    if (item.status === "forgiven" && item.forgiven !== null) forgiven.set(item.id, item);
  }
  for (const item of items) {
    if (item.kind !== "naughty") continue;
    const old = forgiven.get(item.id);
    if (old === undefined || old.forgiven === null) continue;
    item.status = "forgiven";
    item.forgiven = old.forgiven;
    excluded.push({
      id: item.id.replace(/^n:/, "x:"),
      source: { repo: item.repo, type: sourceTypeOfId(item.id), url: item.evidence.url, title: item.title },
      code: "already_forgiven",
      rule_id: "X10",
      reason: `Forgiven on ${kstDate(old.forgiven.at)} — see the forgive log, not the Naughty list.`,
      decided_at: now.toISOString(),
    });
  }
  excluded.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

function clearEvidenceDigests(): void {
  // evidence digests are copied next to the page by copyEvidenceToPublic()
}

export async function runAudit(runtime: AuditRuntime, options: AuditOptions): Promise<AuditResult> {
  const paths = krampusPaths(options.root);
  ensureKrampusDirs(paths);

  const started = runtime.now();
  const steps: RunLog["steps"] = [];
  const step = async <T>(name: string, fn: () => Promise<T> | T): Promise<T> => {
    const mark = performance.now();
    try {
      const value = await fn();
      steps.push({ name, ms: Math.max(0, Math.round(performance.now() - mark)), ok: true });
      return value;
    } catch (error) {
      steps.push({ name, ms: Math.max(0, Math.round(performance.now() - mark)), ok: false });
      runtime.logger.error("krampus.step.failed", {
        "krampus.step": name,
        "error.message": error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  };

  const previous = readLedgerFile(paths);

  // 1. Checkpoint first, then audit.
  const checkpointResult = await step("checkpoint", (): { id: string; meta: CheckpointMeta } | null => {
    if (previous === null) return null;
    const id = uniqueCheckpointId(paths, started);
    const meta = writeCheckpointSnapshot(paths, id, previous, "pre-run", started);
    return { id, meta };
  });

  // 2. GitHub audit (snapshot through the connector, or fixtures in mock mode).
  const snapshot = await step("github.audit", () => runtime.loadSnapshot());
  for (const warning of snapshot.warnings ?? [])
    runtime.logger.warn("github.audit.warning", { "krampus.warning": warning });
  const auditYear = started.getUTCFullYear();
  const classification = classifySnapshot(snapshot, {
    auditYear,
    asOf: started,
    now: started,
    login: snapshot.user.login,
  });
  const items = classification.items;
  const excluded = classification.excluded;
  carryForgiveness(items, excluded, previous, started);

  await step("evidence.verify", async () => {
    for (const item of items) {
      const httpStatus = await runtime.checkLink(item.evidence.url);
      item.evidence_verified = { checked_at: runtime.now().toISOString(), http_status: httpStatus };
    }
  });

  // 3. Pinecone: index, receipts upsert (history + this year), Repeat Offender search.
  await step("pinecone.indexes", async () => {
    await runtime.pinecone.ensureIndex();
  });

  await step("pinecone.upsert", async () => {
    for (const year of PAST_YEARS) {
      const pastItems = classifyPastYear(snapshot, year, snapshot.user.login, started);
      if (pastItems.length === 0) continue;
      const documents: PineconeDocument[] = pastItems.map((item) => toPineconeDocument(item, year));
      await runtime.pinecone.upsertDocuments(`y${year}`, documents, "documents.upsert");
    }
    const currentDocuments = items.map((item) => toPineconeDocument(item, auditYear));
    if (currentDocuments.length > 0) {
      await runtime.pinecone.upsertDocuments(`y${auditYear}`, currentDocuments, "documents.upsert");
    }
  });

  const naughtyItems = items.filter((item) => item.kind === "naughty").sort((a, b) => (a.id < b.id ? -1 : 1));
  await step("pinecone.search", async () => {
    for (const item of naughtyItems) {
      const request = buildSearchRequest(item);
      const outcomes: YearSearchOutcome[] = [];
      for (const year of PAST_YEARS) {
        const namespace = `y${year}`;
        const response = await runtime.pinecone.search(namespace, request);
        const callId = runtime.recorder.calls.at(-1)?.call_id ?? "";
        outcomes.push({ namespace, year, callId, status: response.status, matches: response.matches });
      }
      item.repeat = evaluateRepeat(item, outcomes, auditYear);
    }
  });

  // 4. Weights, receipt, resurrection plan, ledger version/hash.
  applyWeights(items, started);
  const finished = runtime.now();
  const versionDecision = decideVersion(previous, items, excluded);
  const receipt = buildReceipt(versionDecision.version, items, excluded, finished);
  const plan = selectResurrection(items, started);

  const runLog: RunLog = {
    id: runIdFor(started),
    trigger: options.trigger,
    sprite: runtime.sprite,
    started_at: started.toISOString(),
    finished_at: finished.toISOString(),
    duration_ms: Math.max(0, finished.getTime() - started.getTime()),
    steps,
    next_run_at: nextNightlyRun(started),
    call_ids: runtime.recorder.calls.map((call) => call.call_id),
  };
  if (snapshot.repo_scope !== undefined) runLog.repo_scope = snapshot.repo_scope;

  if (runtime.adapterStatus) runLog.adapters = runtime.adapterStatus();
  for (const adapter of runLog.adapters ?? []) {
    runtime.logger.info("adapter.status", {
      "krampus.provider": adapter.provider,
      "krampus.state": adapter.state,
      "krampus.transport": adapter.transport,
      "krampus.requests": adapter.requests,
      "krampus.retries": adapter.retries,
      "krampus.failures": adapter.failures,
      "krampus.rate_limit_remaining": adapter.rate_limit_remaining,
      "http.response.status_code": adapter.last_status,
    });
  }

  const ledger: Ledger = {
    schema: "krampus.ledger.v3",
    ledger_version: versionDecision.version,
    generated_at: finished.toISOString(),
    run: runLog,
    ruleset: { version: RULESET_VERSION },
    receipt,
    items,
    excluded,
    forgiveness_log: previous?.forgiveness_log ?? [],
    resurrection: plan,
    self_verification: PLACEHOLDER_SELF_VERIFICATION,
    pinecone_calls: [...(previous?.pinecone_calls ?? []), ...runtime.recorder.calls],
    checkpoints: [...(previous?.checkpoints ?? [])],
  };

  // 5. Render + self-grade (SV7 scans the rendered HTML, so render once, grade, then render final).
  await step("render", () => {
    const firstHtml = renderControlRoom(ledger);
    let verification = computeSelfVerification({
      ledger,
      html: firstHtml,
      evidenceDir: paths.evidenceDir,
      now: runtime.now(),
    });
    ledger.self_verification = verification;
    const secondHtml = renderControlRoom(ledger);
    const secondVerification = computeSelfVerification({
      ledger,
      html: secondHtml,
      evidenceDir: paths.evidenceDir,
      now: runtime.now(),
    });
    if (secondVerification.passed !== verification.passed || secondVerification.headline !== verification.headline) {
      verification = secondVerification;
      ledger.self_verification = verification;
    }
  });

  // The render step is already in runLog.steps (same array); close the run log with the final time.
  const runEnd = runtime.now();
  runLog.finished_at = runEnd.toISOString();
  runLog.duration_ms = Math.max(0, runEnd.getTime() - started.getTime());

  // Checkpoint entry (appended after the final self-grade so ledger_sha256_after is final).
  if (checkpointResult !== null) {
    const { id, meta } = checkpointResult;
    const checkpoint: Checkpoint = {
      checkpoint_id: id,
      at: started.toISOString(),
      kind: "pre-run",
      ledger_version_before: meta.ledger_version,
      ledger_sha256_before: meta.ledger_sha256,
      ledger_version_after: ledger.ledger_version,
      ledger_sha256_after: ledgerContentSha256(ledger),
      restorable_by: `krampus undo forgive ${id}`,
    };
    ledger.checkpoints.push(checkpoint);
  }

  const html = renderControlRoom(ledger);
  writeLedgerFile(paths, ledger);
  const htmlPath = writeHtmlFile(paths, html);
  runtime.recorder.appendCallsJsonl(join(paths.evidenceDir, "calls.jsonl"));
  clearEvidenceDigests();
  copyEvidenceToPublic(paths);

  runtime.logger.info("krampus.audit.complete", {
    "krampus.run_id": runLog.id,
    "krampus.ledger_version": ledger.ledger_version,
    "krampus.naughty": receipt.counts.naughty,
    "krampus.nice": receipt.counts.nice,
    "krampus.excluded": receipt.counts.excluded,
    "krampus.forgiven": receipt.counts.forgiven,
    "krampus.repeat_offenders": receipt.counts.repeat_offenders,
    "krampus.self_grade": ledger.self_verification.headline,
    "krampus.version_changed": versionDecision.changed,
  });

  return {
    ledger,
    ledgerPath: paths.ledgerFile,
    htmlPath,
    html,
    versionChanged: versionDecision.changed,
    previousVersion: previous?.ledger_version ?? null,
  };
}

function decideVersion(
  previous: Ledger | null,
  items: LedgerItem[],
  excluded: ExcludedCandidate[],
): { version: number; changed: boolean } {
  if (previous === null) return { version: 1, changed: true };
  const sameVersionHash = receiptHashOf(previous.ledger_version, items, excluded);
  if (sameVersionHash === previous.receipt.hash) {
    return { version: previous.ledger_version, changed: false };
  }
  return { version: previous.ledger_version + 1, changed: true };
}

/** Builds an empty ledger shell for unit tests that need a valid base object. */
export function emptyLedger(now: Date): Ledger {
  return {
    schema: "krampus.ledger.v3",
    ledger_version: 1,
    generated_at: now.toISOString(),
    run: {
      id: runIdFor(now),
      trigger: "manual",
      sprite: "mock-local",
      started_at: now.toISOString(),
      finished_at: now.toISOString(),
      duration_ms: 0,
      steps: [],
      next_run_at: nextNightlyRun(now),
    },
    ruleset: { version: RULESET_VERSION },
    receipt: {
      id: `receipt-${kstDate(now.toISOString())}`,
      issued_at: now.toISOString(),
      hash: "sha256:",
      counts: { naughty: 0, nice: 0, excluded: 0, forgiven: 0, repeat_offenders: 0 },
      repeat_badge: null,
      top_evidence: [],
    },
    items: [],
    excluded: [],
    forgiveness_log: [],
    resurrection: null,
    self_verification: PLACEHOLDER_SELF_VERIFICATION,
    pinecone_calls: [],
    checkpoints: [],
  };
}
