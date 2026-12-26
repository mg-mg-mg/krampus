// Pinecone document shape for a receipt (control-room-spec.md §3-6).

import type { LedgerItem, PineconeDocument } from "./types.ts";
import { documentId } from "./canonical.ts";

export const DOCUMENT_BODY_MAX = 1000;

/** body = "<RULE_ID> <repo> <title> — <verdict_reason> (evidence: <url>)", cut at 1,000 chars. */
export function documentBody(item: LedgerItem): string {
  return `${item.rule_id} ${item.repo} ${item.title} — ${item.verdict_reason} (evidence: ${item.evidence.url})`.slice(
    0,
    DOCUMENT_BODY_MAX,
  );
}

/**
 * `_id` = sha256(evidence_url).slice(0, 16) so the same evidence is overwritten, never duplicated.
 * A forgive re-upserts the SAME full document with status "forgiven" (omitted fields are deleted).
 */
export function toPineconeDocument(item: LedgerItem, year: number): PineconeDocument {
  return {
    _id: documentId(item.evidence.url),
    title: item.title,
    body: documentBody(item),
    repo: item.repo,
    year,
    kind: item.kind,
    rule_id: item.rule_id,
    evidence_url: item.evidence.url,
    hash: documentId(item.evidence.url),
    status: item.status,
    forgiven_count: item.forgiven?.count ?? 0,
    anchor_path: item.evidence.anchor?.path ?? null,
  };
}
