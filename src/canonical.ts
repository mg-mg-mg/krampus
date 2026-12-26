// Deterministic hashing: the receipt hash and the ledger content hash.
// SSOT: docs/control-room-spec.md §3-5.

import { createHash } from "node:crypto";
import type { ExcludedCandidate, Ledger, LedgerItem } from "./types.ts";

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      sorted[key] = sortValue(source[key]);
    }
    return sorted;
  }
  return value;
}

/** Keys ascending, no whitespace, UTF-8 (JSON.stringify keeps non-ASCII as UTF-8). */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function compareRows(a: unknown[], b: unknown[]): number {
  const left = canonicalJson(a);
  const right = canonicalJson(b);
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** The payload that is hashed into receipt.hash (§3-5). Deterministic order. */
export function receiptPayload(ledgerVersion: number, items: LedgerItem[], excluded: ExcludedCandidate[]): unknown {
  const itemRows = items.map((item) => [
    item.id,
    item.kind,
    item.rule_id,
    item.repo,
    item.title,
    item.evidence.url,
    item.evidence.created_at,
  ]);
  const excludedRows = excluded.map((entry) => [entry.id, entry.code]);
  return {
    ledger_version: ledgerVersion,
    items: itemRows.sort(compareRows),
    excluded: excludedRows.sort(compareRows),
  };
}

/** "sha256:" + hex(sha256(utf8(canonicalJson(payload)))) */
export function receiptHashOf(ledgerVersion: number, items: LedgerItem[], excluded: ExcludedCandidate[]): string {
  const payload = receiptPayload(ledgerVersion, items, excluded);
  return `sha256:${sha256Hex(canonicalJson(payload))}`;
}

/**
 * Hash of the ledger's state — the fields a checkpoint restores (version, receipt, items, excluded,
 * resurrection). Run logs, timestamps, self-grade, checkpoints and other append-only trails are
 * excluded, so an unchanged re-audit hashes the same before and after, and a restored snapshot
 * hashes to the value it had before the forgive was applied.
 */
export function ledgerContentSha256(ledger: Ledger): string {
  const state = {
    schema: ledger.schema,
    ledger_version: ledger.ledger_version,
    receipt: ledger.receipt,
    items: ledger.items,
    excluded: ledger.excluded,
    resurrection: ledger.resurrection,
  };
  return sha256Hex(canonicalJson(state));
}

/** Pinecone document `_id` (§3-6): sha256(evidence_url) first 16 hex characters. */
export function documentId(evidenceUrl: string): string {
  return sha256Hex(evidenceUrl).slice(0, 16);
}

/** Full-length ledger sha for arbitrary JSON (used to check a restored snapshot). */
export function jsonSha256(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}
