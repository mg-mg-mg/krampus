import { describe, expect, test } from "bun:test";
import {
  ARCHIVE_AFTER_DAYS,
  NEATNESS,
  RULE_PRIORITY,
  computeWeight,
  overdueDays,
  recencyOf,
  selectResurrection,
} from "../src/resurrection.ts";
import type { LedgerItem, RuleId } from "../src/types.ts";
import { FIXED_NOW } from "./helpers.ts";

function naughty(rule: RuleId, days: number, repeatCount: number, id: string): LedgerItem {
  const observed: Record<string, string | number | boolean> = {};
  const threshold: Record<string, string | number> = {};
  if (rule === "N1") {
    observed.age_days = days;
    threshold.min_age_days = 7;
  } else if (rule === "N2") {
    observed.last_activity_age_days = days;
    threshold.min_idle_days = 30;
  } else if (rule === "N3") {
    observed.marker_present = true;
    threshold.min_markers = 1;
  } else {
    observed.days_since_push = days;
    threshold.min_dormant_days = 90;
  }
  const years = [2024, 2025, 2026].slice(0, Math.max(1, repeatCount - 1));
  const matches = years.map((year) => ({
    namespace: `y${year}`,
    doc_id: `doc${year}`,
    title: "mg-mg-mg/example",
    score: 0.032786883,
    anchor: "same_repo_keyword" as const,
    call_id: "pc-100",
    evidence_url: "https://github.com/mg-mg-mg/example",
  }));
  return {
    id: `n:mg-mg-mg/example:${id}:repo`,
    kind: "naughty",
    rule_id: rule,
    repo: "mg-mg-mg/example",
    title: "mg-mg-mg/example",
    evidence: {
      url: "https://github.com/mg-mg-mg/example",
      anchor: null,
      created_at: "2020-01-01T00:00:00Z",
      last_activity_at: "2025-01-01T00:00:00Z",
      age_days: days,
    },
    rule_check: { predicate: "test", observed, threshold, passed: true },
    verdict_reason: "test",
    weight: 0,
    repeat: {
      count: repeatCount,
      years: [...years, 2026].sort((a, b) => a - b),
      badge: repeatCount >= 2,
      matches,
      considered: [],
    },
    status: "open",
    forgiven: null,
    evidence_verified: null,
  };
}

describe("resurrection weighting (M4)", () => {
  test("recency counts days past the rule's own line, not days since activity", () => {
    const issue = naughty("N2", 41, 1, "issue");
    const repo104 = naughty("N4", 104, 1, "repo104");
    const repoOld = naughty("N4", 3628, 1, "repoold");
    expect(overdueDays(issue, FIXED_NOW)).toBe(11);
    expect(overdueDays(repo104, FIXED_NOW)).toBe(14);
    expect(overdueDays(repoOld, FIXED_NOW)).toBe(3538);
    expect(recencyOf(issue, FIXED_NOW)).toBeCloseTo(1 - 11 / 365, 3);
    expect(recencyOf(repo104, FIXED_NOW)).toBeCloseTo(1 - 14 / 365, 3);
    expect(recencyOf(repoOld, FIXED_NOW)).toBe(0);
  });

  test("N1/N2/N3 priority outranks a dormant repo even when the dormant repo repeats", () => {
    expect(RULE_PRIORITY.N1).toBeGreaterThan(RULE_PRIORITY.N2);
    expect(RULE_PRIORITY.N2).toBeGreaterThan(RULE_PRIORITY.N3);
    expect(RULE_PRIORITY.N3).toBeGreaterThan(RULE_PRIORITY.N4);
    const staleIssue = naughty("N2", 104, 1, "issue");
    const dormantRepeat = naughty("N4", 104, 4, "repo");
    expect(computeWeight(staleIssue, FIXED_NOW)).toBeGreaterThan(computeWeight(dormantRepeat, FIXED_NOW));
    expect(NEATNESS.N1).toBeGreaterThan(NEATNESS.N4);
  });

  test("an item two years past its line gets an archive plan; a fresher one gets a revive plan", () => {
    const old = naughty("N4", 90 + ARCHIVE_AFTER_DAYS + 10, 4, "old");
    const fresh = naughty("N4", 104, 4, "fresh");
    fresh.repo = "mg-mg-mg/fresh-repo";
    fresh.id = "n:mg-mg-mg/fresh-repo:repo:repo";
    old.id = "n:mg-mg-mg/example:old:repo";
    old.weight = computeWeight(old, FIXED_NOW);
    fresh.weight = computeWeight(fresh, FIXED_NOW);
    // A dormant repo that is two years past the line is ranked below the fresher one…
    expect(old.weight).toBeLessThan(fresh.weight);
    // …and when it is the candidate, its plan is an archive plan, not a revive plan.
    const plan = selectResurrection([old], FIXED_NOW);
    expect(plan?.kind).toBe("archive");
    expect(plan?.steps[0]?.title).toBe("Archive the repository");
    expect(plan?.issue_draft.title).toBe("Archive: mg-mg-mg/example");

    const revivePlan = selectResurrection([fresh], FIXED_NOW);
    expect(revivePlan?.kind).toBe("revive");
    expect(revivePlan?.steps[0]?.title).toBe("Decide: revive or archive");
    expect(revivePlan?.issue_draft.title).toBe("Resurrect: mg-mg-mg/example");
  });
});
