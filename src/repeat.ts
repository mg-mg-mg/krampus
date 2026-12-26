// Repeat Offender: search past-year Pinecone namespaces for the same broken promise and record
// why a year was counted — or why it was not (`considered`). SSOT: control-room-spec.md §4-4.

import type {
  AnchorType,
  DocumentSearchRequest,
  LedgerItem,
  RepeatConsidered,
  RepeatMatch,
  RepeatResult,
  SearchMatch,
} from "./types.ts";
import { jaccard, titleTokens } from "./text.ts";

export const KEYWORD_JACCARD_MIN = 0.5;
export const SCORE_MIN = 0.6;

export interface YearSearchOutcome {
  namespace: string;
  year: number;
  callId: string;
  status: number;
  matches: SearchMatch[];
}

/** Hybrid document search: text + embed scored on `body`, fused with RRF, filtered to the repo. */
export function buildSearchRequest(item: LedgerItem): DocumentSearchRequest {
  const query = `${item.rule_id} ${item.repo} ${item.title}`;
  return {
    score_by: [
      { type: "text", fields: ["body"], query },
      { type: "embed", fields: ["body"], query },
    ],
    fusion: { type: "rrf", include_scores: true },
    top_k: 5,
    filter: { repo: { $eq: item.repo } },
    include_fields: ["title", "repo", "year", "rule_id", "evidence_url", "anchor_path"],
  };
}

function anchorFor(
  item: LedgerItem,
  itemPath: string | null,
  itemTokens: Set<string>,
  match: SearchMatch,
): AnchorType | null {
  const fields = match.fields;
  if (itemPath !== null && fields.anchor_path === itemPath) return "same_repo_file";
  if (fields.rule_id === item.rule_id) {
    if (jaccard(itemTokens, titleTokens(fields.title ?? "")) >= KEYWORD_JACCARD_MIN) return "same_repo_keyword";
    if (match._score >= SCORE_MIN) return "same_repo_score";
  }
  return null;
}

/**
 * Adopts at most one match per past namespace:
 *  A same_repo_file    — anchor_path equals this item's anchor path
 *  B same_repo_keyword — same rule_id and normalized title-token Jaccard >= 0.50
 *  C same_repo_score   — same rule_id and _score >= 0.60
 * Everything not adopted lands in `considered` with the reason (the falsifiable part of ×N).
 */
export function evaluateRepeat(item: LedgerItem, outcomes: YearSearchOutcome[], auditYear: number): RepeatResult {
  const matches: RepeatMatch[] = [];
  const considered: RepeatConsidered[] = [];
  const itemPath = item.evidence.anchor?.path ?? null;
  const itemTokens = titleTokens(item.title);

  for (const outcome of outcomes) {
    const namespace = outcome.namespace;
    if (outcome.status !== 200) {
      considered.push({
        namespace,
        best_doc_id: null,
        best_score: null,
        outcome: "no_match",
        reason: `search returned HTTP ${outcome.status} — not counted`,
      });
      continue;
    }
    if (outcome.matches.length === 0) {
      considered.push({
        namespace,
        best_doc_id: null,
        best_score: null,
        outcome: "no_match",
        reason: `no document for this repo in ${namespace}`,
      });
      continue;
    }
    const sameRepo = outcome.matches.filter((match) => match.fields.repo === item.repo);
    if (sameRepo.length === 0) {
      const top = outcome.matches.at(0);
      considered.push({
        namespace,
        best_doc_id: top?._id ?? null,
        best_score: top?._score ?? null,
        outcome: "rejected_other_repo",
        reason: `top match belongs to ${top?.fields.repo ?? "another repo"} — same repo required`,
      });
      continue;
    }
    const sorted = [...sameRepo].sort((left, right) =>
      right._score !== left._score ? right._score - left._score : left._id.localeCompare(right._id),
    );
    let adopted: { match: SearchMatch; anchor: AnchorType } | null = null;
    for (const candidate of sorted) {
      const anchor = anchorFor(item, itemPath, itemTokens, candidate);
      if (anchor !== null) {
        adopted = { match: candidate, anchor };
        break;
      }
    }
    if (adopted === null) {
      const top = sorted[0];
      if (top === undefined) continue;
      const overlap = jaccard(itemTokens, titleTokens(top.fields.title ?? ""));
      const ruleNote =
        top.fields.rule_id === item.rule_id
          ? `same rule ${item.rule_id}`
          : `rule ${top.fields.rule_id ?? "?"} ≠ ${item.rule_id}`;
      considered.push({
        namespace,
        best_doc_id: top._id,
        best_score: top._score,
        outcome: "rejected_weak",
        reason:
          `best match ${top._id} scored ${top._score.toFixed(2)} with ${ruleNote} and title overlap ${overlap.toFixed(2)} — ` +
          "no anchor (need same file, same rule + overlap ≥ 0.50, or same rule + score ≥ 0.60)",
      });
      continue;
    }
    const match = adopted.match;
    matches.push({
      namespace,
      doc_id: match._id,
      title: match.fields.title ?? "",
      score: match._score,
      anchor: adopted.anchor,
      call_id: outcome.callId,
      evidence_url: match.fields.evidence_url ?? "",
    });
  }

  matches.sort((left, right) => Number(left.namespace.slice(1)) - Number(right.namespace.slice(1)));
  const pastYears = matches.map((match) => Number(match.namespace.slice(1)));
  const years = [auditYear, ...pastYears].sort((left, right) => left - right);
  const count = 1 + matches.length;
  return { count, years, badge: count >= 2, matches, considered };
}
