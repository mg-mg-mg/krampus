// Forgive is reversible: `forgive <item_id>` snapshots the ledger first, marks the item forgiven,
// re-upserts the SAME Pinecone document with status "forgiven" (forgiven_count + 1), and bumps the
// ledger version. `undo forgive <checkpoint_id>` restores the snapshot — same version, same hash.
// SSOT: control-room-spec.md §3-3 (ForgivenessEntry, Checkpoint), §7.

import { join } from "node:path";
import type { Checkpoint, ExcludedCandidate, ForgivenessEntry, Ledger, LedgerItem } from "./types.ts";
import { ledgerContentSha256, receiptHashOf } from "./canonical.ts";
import { buildReceipt, type AuditRuntime } from "./audit.ts";
import { sourceTypeOfId } from "./rules.ts";
import { toPineconeDocument } from "./documents.ts";
import { computeSelfVerification } from "./self-grade.ts";
import { renderControlRoom } from "./render.ts";
import { kstDate, runIdFor } from "./time.ts";
import {
  copyEvidenceToPublic,
  krampusPaths,
  readCheckpointSnapshot,
  readLedgerFile,
  uniqueCheckpointId,
  writeCheckpointSnapshot,
  writeHtmlFile,
  writeLedgerFile,
} from "./store.ts";

export interface ForgiveRuntime extends Pick<
  AuditRuntime,
  "adapterStatus" | "sprite" | "now" | "pinecone" | "recorder" | "logger"
> {
  root: string;
}

export interface ForgiveResult {
  ledger: Ledger;
  ledgerPath: string;
  htmlPath: string;
  entry: ForgivenessEntry;
  checkpointId: string;
  versionBefore: number;
  versionAfter: number;
  hashBefore: string;
  hashAfter: string;
}

export interface UndoResult {
  ledger: Ledger;
  ledgerPath: string;
  htmlPath: string;
  checkpointId: string;
  version: number;
  hash: string;
  identical: boolean;
}

function auditYearOf(ledger: Ledger): number {
  return Number(kstDate(ledger.receipt.issued_at).slice(0, 4));
}

function refreshSelfGrade(ledger: Ledger, now: Date, evidenceDir: string): string {
  const firstHtml = renderControlRoom(ledger);
  ledger.self_verification = computeSelfVerification({ ledger, html: firstHtml, evidenceDir, now });
  const html = renderControlRoom(ledger);
  const second = computeSelfVerification({ ledger, html, evidenceDir, now });
  if (second.passed !== ledger.self_verification.passed || second.headline !== ledger.self_verification.headline) {
    ledger.self_verification = second;
  }
  return renderControlRoom(ledger);
}

/** An undo record gets its own checkpoint id: `<base>-undo` (then -undo-2, …) so P6 never repeats an id. */
function uniqueUndoCheckpointId(base: string, checkpoints: Checkpoint[]): string {
  const taken = new Set(checkpoints.map((entry) => entry.checkpoint_id));
  const candidate = `${base}-undo`;
  if (!taken.has(candidate)) return candidate;
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const next = `${base}-undo-${suffix}`;
    if (!taken.has(next)) return next;
  }
  return `${base}-undo-${Date.now()}`;
}

export async function forgiveItem(runtime: ForgiveRuntime, itemId: string): Promise<ForgiveResult> {
  const paths = krampusPaths(runtime.root);
  const ledger = readLedgerFile(paths);
  if (ledger === null) throw new Error(`no ledger at ${paths.ledgerFile} — run "krampus audit" first`);
  const item: LedgerItem | undefined = ledger.items.find((candidate) => candidate.id === itemId);
  if (item === undefined) throw new Error(`item ${itemId} is not in the ledger`);
  if (item.status === "forgiven") {
    throw new Error(`item ${itemId} is already forgiven (${item.forgiven?.at ?? "unknown time"})`);
  }

  const now = runtime.now();
  const versionBefore = ledger.ledger_version;
  const hashBefore = ledger.receipt.hash;

  // 1. Snapshot first — a forgive can always be undone.
  const checkpointId = uniqueCheckpointId(paths, now);
  const meta = writeCheckpointSnapshot(paths, checkpointId, ledger, "pre-forgive", now);

  // 2. Pinecone first: re-upsert the same _id with the full document, status "forgiven".
  //    If the gateway refuses, the ledger is left untouched.
  const namespace = `y${auditYearOf(ledger)}`;
  const count = (item.forgiven?.count ?? 0) + 1;
  const forgivenItem: LedgerItem = {
    ...item,
    status: "forgiven",
    forgiven: { at: now.toISOString(), checkpoint_id: checkpointId, count },
  };
  const result = await runtime.pinecone.upsertDocuments(
    namespace,
    [toPineconeDocument(forgivenItem, auditYearOf(ledger))],
    "documents.upsert.forgive",
  );
  const call = runtime.recorder.calls.at(-1);
  if (result.status < 200 || result.status >= 300 || call === undefined) {
    throw new Error(`Pinecone forgive upsert failed with HTTP ${result.status}`);
  }
  ledger.pinecone_calls = [...ledger.pinecone_calls, ...runtime.recorder.calls];

  // 3. Mark the item forgiven and show it in the ledger as excluded X10 already_forgiven.
  item.status = "forgiven";
  item.forgiven = forgivenItem.forgiven;
  const x10: ExcludedCandidate = {
    id: item.id.replace(/^n:/, "x:"),
    source: { repo: item.repo, type: sourceTypeOfId(item.id), url: item.evidence.url, title: item.title },
    code: "already_forgiven",
    rule_id: "X10",
    reason: `Forgiven on ${kstDate(now.toISOString())} — see the forgive log, not the Naughty list.`,
    decided_at: now.toISOString(),
  };
  ledger.excluded = [...ledger.excluded.filter((entry) => entry.id !== x10.id), x10].sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  );

  // 4. Version + hash move together (ledger_version is part of the receipt payload).
  const versionAfter = versionBefore + 1;
  const hashAfter = receiptHashOf(versionAfter, ledger.items, ledger.excluded);
  ledger.ledger_version = versionAfter;
  ledger.receipt = buildReceipt(versionAfter, ledger.items, ledger.excluded, now);
  ledger.generated_at = now.toISOString();
  ledger.run = {
    id: runIdFor(now),
    trigger: "forgive",
    sprite: runtime.sprite,
    started_at: now.toISOString(),
    finished_at: now.toISOString(),
    duration_ms: 0,
    steps: [
      { name: "checkpoint", ms: 0, ok: true },
      { name: "pinecone.upsert.forgive", ms: 0, ok: true },
      { name: "render", ms: 0, ok: true },
    ],
    next_run_at: ledger.run.next_run_at,
    call_ids: [call.call_id],
    ...(ledger.run.repo_scope === undefined ? {} : { repo_scope: ledger.run.repo_scope }),
  };

  if (runtime.adapterStatus) ledger.run.adapters = runtime.adapterStatus();

  const entry: ForgivenessEntry = {
    id: `fg-${String(ledger.forgiveness_log.length + 1).padStart(3, "0")}`,
    item_id: itemId,
    at: now.toISOString(),
    ledger_version_before: versionBefore,
    ledger_version_after: versionAfter,
    before_hash: hashBefore,
    after_hash: hashAfter,
    checkpoint_id: checkpointId,
    pinecone_call_id: call.call_id,
    note: `Forgiven · status "forgiven" upserted to ${namespace} · forgiven_count ${count}`,
  };
  ledger.forgiveness_log = [...ledger.forgiveness_log, entry];

  const checkpoint: Checkpoint = {
    checkpoint_id: checkpointId,
    at: now.toISOString(),
    kind: "pre-forgive",
    ledger_version_before: meta.ledger_version,
    ledger_sha256_before: meta.ledger_sha256,
    ledger_version_after: ledger.ledger_version,
    ledger_sha256_after: ledgerContentSha256(ledger),
    restorable_by: `krampus undo forgive ${checkpointId}`,
  };
  ledger.checkpoints = [...ledger.checkpoints, checkpoint];

  const html = refreshSelfGrade(ledger, now, paths.evidenceDir);
  writeLedgerFile(paths, ledger);
  const htmlPath = writeHtmlFile(paths, html);
  runtime.recorder.appendCallsJsonl(join(paths.evidenceDir, "calls.jsonl"));
  copyEvidenceToPublic(paths);

  runtime.logger.info("krampus.forgive", {
    "krampus.item_id": itemId,
    "krampus.checkpoint_id": checkpointId,
    "krampus.ledger_version_before": versionBefore,
    "krampus.ledger_version_after": versionAfter,
    "krampus.call_id": call.call_id,
  });

  return {
    ledger,
    ledgerPath: paths.ledgerFile,
    htmlPath,
    entry,
    checkpointId,
    versionBefore,
    versionAfter,
    hashBefore,
    hashAfter,
  };
}

export async function undoForgive(runtime: ForgiveRuntime, checkpointId: string): Promise<UndoResult> {
  const paths = krampusPaths(runtime.root);
  const current = readLedgerFile(paths);
  if (current === null) throw new Error(`no ledger at ${paths.ledgerFile}`);
  const snapshot = readCheckpointSnapshot(paths, checkpointId);
  if (snapshot === null) throw new Error(`checkpoint ${checkpointId} not found in ${paths.checkpointsDir}`);
  if (!snapshot.shaMatches) {
    throw new Error(`checkpoint ${checkpointId} failed its sha256 check — refusing to restore`);
  }

  const now = runtime.now();
  const shaBefore = ledgerContentSha256(current);

  // Restore the content state from the snapshot; keep the append-only trails.
  const restored: Ledger = {
    ...snapshot.ledger,
    forgiveness_log: current.forgiveness_log,
    pinecone_calls: current.pinecone_calls,
    checkpoints: current.checkpoints,
  };
  const undoEntry: Checkpoint = {
    checkpoint_id: uniqueUndoCheckpointId(checkpointId, current.checkpoints),
    at: now.toISOString(),
    kind: "undo-forgive",
    ledger_version_before: current.ledger_version,
    ledger_sha256_before: shaBefore,
    ledger_version_after: restored.ledger_version,
    ledger_sha256_after: ledgerContentSha256(restored),
    restorable_by: `snapshot info — undo record for ${checkpointId}`,
  };
  restored.checkpoints = [...current.checkpoints, undoEntry];

  // Recompute the self-grade on the restored ledger (SV6 grades the restored run's own calls).
  const html = refreshSelfGrade(restored, now, paths.evidenceDir);
  writeLedgerFile(paths, restored);
  const htmlPath = writeHtmlFile(paths, html);
  copyEvidenceToPublic(paths);

  const identical =
    restored.receipt.hash === snapshot.ledger.receipt.hash &&
    restored.ledger_version === snapshot.ledger.ledger_version;
  runtime.logger.info("krampus.undo_forgive", {
    "krampus.checkpoint_id": checkpointId,
    "krampus.ledger_version": restored.ledger_version,
    "krampus.identical": identical,
  });

  return {
    ledger: restored,
    ledgerPath: paths.ledgerFile,
    htmlPath,
    checkpointId,
    version: restored.ledger_version,
    hash: restored.receipt.hash,
    identical,
  };
}

/** What a snapshot knows: used by tests and the CLI summary. */
export function snapshotSummary(checkpointId: string, ledger: Ledger): string {
  return `${checkpointId} · v${ledger.ledger_version} · ${ledger.receipt.hash.slice(0, 18)}…`;
}
