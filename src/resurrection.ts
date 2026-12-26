// Weights, Resurrection plan selection and the generator for the 3 × 30-minute plan + issue draft.
// SSOT: control-room-spec.md §4-5. Numbers in the copy come only from ledger facts (SV8).

import type { LedgerItem, ResurrectionPlan, RuleId } from "./types.ts";
import { clamp, round3 } from "./text.ts";

export const NEATNESS: Record<RuleId, number> = { N1: 0.8, N2: 0.7, N3: 0.55, N4: 0.35, P1: 0, P2: 0, P3: 0, P4: 0 };
export const RECENCY_WINDOW_DAYS = 30;
export const RECENCY_WEIGHT = 0.4;
export const NEATNESS_WEIGHT = 0.4;
export const REPEAT_WEIGHT = 0.2;
export const REPEAT_SCALE = 4;
/** Formula constants that may appear in the score_formula copy (SV8 allowlist). */
export const FORMULA_CONSTANTS = [
  RECENCY_WEIGHT,
  NEATNESS_WEIGHT,
  REPEAT_WEIGHT,
  REPEAT_SCALE,
  RECENCY_WINDOW_DAYS,
].map((value) => String(value));

const DAY_MS = 86_400_000;

export function recencyOf(item: LedgerItem, now: Date): number {
  const days = (now.getTime() - Date.parse(item.evidence.last_activity_at)) / DAY_MS;
  return round3(clamp(1 - days / RECENCY_WINDOW_DAYS, 0, 1));
}

/** weight = 0.4·recency + 0.4·neatness + 0.2·(repeat.count/4) */
export function computeWeight(item: LedgerItem, now: Date): number {
  const recency = recencyOf(item, now);
  const neatness = NEATNESS[item.rule_id];
  const repeatShare = item.repeat.count / REPEAT_SCALE;
  return round3(RECENCY_WEIGHT * recency + NEATNESS_WEIGHT * neatness + REPEAT_WEIGHT * repeatShare);
}

/** Fills items[].weight in place: naughty items are ranked, nice items carry 0. */
export function applyWeights(items: LedgerItem[], now: Date): void {
  for (const item of items) {
    item.weight = item.kind === "naughty" ? computeWeight(item, now) : 0;
  }
}

function scoreFormula(item: LedgerItem, now: Date): string {
  const recency = recencyOf(item, now);
  const neatness = NEATNESS[item.rule_id];
  return (
    `weight = ${RECENCY_WEIGHT}·recency(${recency.toFixed(2)}) + ${NEATNESS_WEIGHT}·neatness(${neatness.toFixed(2)}) + ` +
    `${REPEAT_WEIGHT}·(repeat.count/${REPEAT_SCALE} = ${item.repeat.count}/${REPEAT_SCALE}) = ${item.weight.toFixed(3)}`
  );
}

function pastYearsText(item: LedgerItem): string {
  const years = item.repeat.matches.map((match) => match.namespace.slice(1));
  if (years.length === 0) return "no past year";
  if (years.length === 1) return years[0] ?? "";
  return `${years.slice(0, -1).join(", ")} and ${years.at(-1)}`;
}

interface StepText {
  title: string;
  detail: string;
}

function stepsFor(item: LedgerItem): StepText[] {
  const repo = item.repo;
  const age = item.evidence.age_days;
  const count = item.repeat.count;
  const yearsText = pastYearsText(item);
  const number = item.id.split(":").at(-1) ?? "";
  const observed = item.rule_check.observed;

  switch (item.rule_id) {
    case "N1": {
      const minAge = Number(item.rule_check.threshold.min_age_days ?? 7);
      return [
        {
          title: "Re-open the thread",
          detail: `Read PR #${number} (${age} days old, ${age - minAge} days past the ${minAge}-day line) and write the one blocking question as a comment.`,
        },
        {
          title: "Land the smallest slice",
          detail: `Cut the patch down to one reviewable slice in ${repo} and push a test that proves it.`,
        },
        {
          title: "Close the loop",
          detail: `Ask for review, cite the ${yearsText} receipts (REPEAT OFFENDER ×${count}), and merge or close it before the next nightly audit.`,
        },
      ];
    }
    case "N2": {
      const idle = Number(observed.last_activity_age_days ?? age);
      return [
        {
          title: "Answer the last comment",
          detail: `Open issue #${number} (${idle} days idle) and write the one decision that unblocks it.`,
        },
        {
          title: "Do the smallest next step",
          detail: `Spend the second block on the smallest step the issue names in ${repo}.`,
        },
        {
          title: "Close or re-scope",
          detail: `Post the result, cite the ${yearsText} receipts (REPEAT OFFENDER ×${count}), then close or re-scope the issue.`,
        },
      ];
    }
    case "N3": {
      const keyword = String(observed.keyword ?? "TODO");
      const path = String(observed.path ?? "the file");
      const line = Number(observed.line ?? 0);
      const shortSha = number.slice(0, 7);
      return [
        {
          title: "Find the marker",
          detail: `Open ${path}:${line} (${keyword}) and decide fix or delete.`,
        },
        {
          title: "Fix the smallest slice",
          detail: `Replace the ${keyword} in ${repo} with the smallest working change and a test.`,
        },
        {
          title: "Close the loop",
          detail: `Reference commit ${shortSha} in the PR, cite the ${yearsText} receipts (REPEAT OFFENDER ×${count}), and close it out.`,
        },
      ];
    }
    case "N4":
    default: {
      const days = Number(observed.days_since_push ?? age);
      return [
        {
          title: "Decide: revive or archive",
          detail: `Open ${repo} (${days} days since the last push) and pick revive or archive.`,
        },
        {
          title: "One small commit",
          detail: `Make one small, real commit to ${repo} — or archive it with a note.`,
        },
        {
          title: "Close the loop",
          detail: `Write down the decision, cite the ${yearsText} receipts (REPEAT OFFENDER ×${count}), and set the next check.`,
        },
      ];
    }
  }
}

function buildPlan(item: LedgerItem, now: Date): ResurrectionPlan {
  const steps = stepsFor(item).map((step, index) => ({
    order: (index + 1) as 1 | 2 | 3,
    minutes: 30 as const,
    title: step.title,
    detail: step.detail,
  }));

  const cites = item.repeat.matches
    .map((match) => `${match.namespace.slice(1)} receipt ${match.doc_id} (score ${match.score})`)
    .join(", ");
  const why =
    item.repeat.matches.length > 0
      ? `Flagged again: ${cites} — a REPEAT OFFENDER ×${item.repeat.count} that has waited ${item.evidence.age_days} days in ${item.repo}.`
      : `Waited ${item.evidence.age_days} days in ${item.repo}.`;

  const history = item.repeat.matches
    .map(
      (match) =>
        `- ${match.namespace.slice(1)}: ${match.evidence_url} (doc ${match.doc_id}, score ${match.score}, anchor ${match.anchor})`,
    )
    .join("\n");

  const body = [
    `Rule ${item.rule_id}: ${item.rule_check.predicate}`,
    `Evidence: ${item.evidence.url}`,
    `Waited ${item.evidence.age_days} days in ${item.repo}.`,
    "",
    "Repeat history:",
    history,
    "",
    "Plan (3 × 30 min):",
    steps.map((step) => `${step.order}. ${step.title} — ${step.detail}`).join("\n"),
    "",
    "Draft only — Krampus does not open issues for you.",
  ].join("\n");

  return {
    item_id: item.id,
    score: item.weight,
    score_formula: scoreFormula(item, now),
    why,
    cited_doc_ids: item.repeat.matches.map((match) => match.doc_id),
    steps,
    issue_draft: { title: `Resurrect: ${item.title}`, body, created: false },
  };
}

/** Picks one repo to revive: highest weight among open Repeat Offenders; null when there is none. */
export function selectResurrection(items: LedgerItem[], now: Date): ResurrectionPlan | null {
  const candidates = items.filter((item) => item.kind === "naughty" && item.status === "open" && item.repeat.badge);
  if (candidates.length === 0) return null;
  const ranked = [...candidates].sort((left, right) => {
    if (right.weight !== left.weight) return right.weight - left.weight;
    if (right.repeat.count !== left.repeat.count) return right.repeat.count - left.repeat.count;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  const chosen = ranked[0];
  return chosen === undefined ? null : buildPlan(chosen, now);
}
