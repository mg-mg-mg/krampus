import { describe, expect, test } from "bun:test";
import { buildSearchRequest, evaluateRepeat, readScore, RRF_MAX_SCORE, type YearSearchOutcome } from "../src/repeat.ts";
import { classifySnapshot } from "../src/rules.ts";
import { loadSnapshotFixture } from "../src/mock-runtime.ts";
import { FIXED_NOW } from "./helpers.ts";
import type { LedgerItem, SearchMatch } from "../src/types.ts";

const snapshot = loadSnapshotFixture();
const classification = classifySnapshot(snapshot, {
  auditYear: 2026,
  asOf: FIXED_NOW,
  now: FIXED_NOW,
  login: "mg-mg-mg",
});

function naughty(suffix: string): LedgerItem {
  const item = classification.items.find((entry) => entry.kind === "naughty" && entry.id.endsWith(suffix));
  if (item === undefined) throw new Error(`fixture item ${suffix} not found`);
  return structuredClone(item);
}

function match(fields: Partial<SearchMatch["fields"]>, id: string, score: number): SearchMatch {
  const full: SearchMatch["fields"] = {
    title: "x",
    repo: "mg-mg-mg/krampus",
    rule_id: "N1",
    anchor_path: null,
    ...fields,
  };
  return { _id: id, _score: score, fields: full };
}

function outcome(namespace: string, matches: SearchMatch[], status = 200): YearSearchOutcome {
  return { namespace, year: Number(namespace.slice(1)), callId: "pc-100", status, matches };
}

describe("buildSearchRequest", () => {
  test("uses text+embed on body, RRF fusion, top_k 5, repo filter and include_fields", () => {
    const request = buildSearchRequest(naughty("pr:42"));
    expect(request.score_by).toEqual([
      { type: "text", fields: ["body"], query: "N1 mg-mg-mg/krampus Add retry to the scheduler" },
      { type: "embed", fields: ["body"], query: "N1 mg-mg-mg/krampus Add retry to the scheduler" },
    ]);
    expect(request.fusion).toEqual({ type: "rrf", include_scores: true });
    expect(request.top_k).toBe(5);
    expect(request.filter).toEqual({ repo: { $eq: "mg-mg-mg/krampus" } });
    expect(request.include_fields).toContain("anchor_path");
  });
});

describe("evaluateRepeat", () => {
  test("adopts same_repo_keyword matches and counts ×3 across 2024, 2025, 2026", () => {
    const item = naughty("pr:42");
    const repeat = evaluateRepeat(
      item,
      [
        outcome("y2023", []),
        outcome("y2024", [match({ title: "retry the scheduler", rule_id: "N1" }, "doc2024", 0.48)]),
        outcome("y2025", [match({ title: "Add retry to scheduler", rule_id: "N1" }, "doc2025", 0.64)]),
      ],
      2026,
    );
    expect(repeat.count).toBe(3);
    expect(repeat.years).toEqual([2024, 2025, 2026]);
    expect(repeat.badge).toBe(true);
    expect(repeat.matches.map((entry) => entry.anchor)).toEqual(["same_repo_keyword", "same_repo_keyword"]);
    expect(repeat.matches.map((entry) => entry.doc_id)).toEqual(["doc2024", "doc2025"]);
    expect(repeat.considered).toHaveLength(1);
    expect(repeat.considered[0]).toMatchObject({ namespace: "y2023", outcome: "no_match", best_doc_id: null });
  });

  test("adopts same_repo_file when anchor_path equals the item's anchor path", () => {
    const item = naughty("commit:9c8d1f2"); // anchor src/sched.ts
    const repeat = evaluateRepeat(
      item,
      [
        outcome("y2023", []),
        outcome("y2024", [
          match({ title: "totally different", rule_id: "N3", anchor_path: "src/sched.ts" }, "docfile", 0.4),
        ]),
        outcome("y2025", [match({ title: "unrelated", rule_id: "N1", anchor_path: null }, "other", 0.4)]),
      ],
      2026,
    );
    expect(repeat.count).toBe(2);
    expect(repeat.matches[0]?.anchor).toBe("same_repo_file");
    expect(repeat.matches[0]?.doc_id).toBe("docfile");
    expect(repeat.considered.find((entry) => entry.namespace === "y2025")?.outcome).toBe("rejected_weak");
  });

  test("adopts same_repo_score on the cosine scale when the same rule scores >= 0.60 with a different title", () => {
    const item = naughty("pr:42");
    const repeat = evaluateRepeat(
      item,
      [
        outcome("y2023", []),
        outcome("y2024", [match({ title: "completely other words", rule_id: "N1" }, "docscore", 0.65)]),
        outcome("y2025", []),
      ],
      2026,
    );
    expect(repeat.count).toBe(2);
    expect(repeat.matches[0]?.anchor).toBe("same_repo_score");
  });

  test("adopts same_repo_score from live RRF _clauses (rank 1 + rank 1 ≈ 0.0328) with a different title", () => {
    const item = naughty("pr:42");
    const live = match({ title: "completely other words", rule_id: "N1" }, "docscore", 0.032786883);
    live.clauses = [
      { rank: 1, score: 6.86 },
      { rank: 1, score: 0.56 },
    ];
    const repeat = evaluateRepeat(item, [outcome("y2023", []), outcome("y2024", [live]), outcome("y2025", [])], 2026);
    expect(repeat.count).toBe(2);
    expect(repeat.matches[0]?.anchor).toBe("same_repo_score");
  });

  test("rejects a same-rule RRF match whose clauses rank too low (normalised RRF < 0.90)", () => {
    const item = naughty("pr:42");
    const weak = match({ title: "completely other words", rule_id: "N1" }, "docweak", 0.023);
    weak.clauses = [
      { rank: 12, score: 1.1 },
      { rank: 15, score: 0.3 },
    ];
    const repeat = evaluateRepeat(item, [outcome("y2023", []), outcome("y2024", [weak]), outcome("y2025", [])], 2026);
    expect(repeat.count).toBe(1);
    const considered = repeat.considered.find((entry) => entry.namespace === "y2024");
    expect(considered?.outcome).toBe("rejected_weak");
    expect(considered?.reason).toContain("RRF 0.023");
    expect(considered?.reason).toContain("RRF ≥ 0.90");
  });

  test("readScore: RRF clauses are normalised to the 2-clause maximum; cosine _score keeps 0.60", () => {
    const top = match({ rule_id: "N4" }, "a", RRF_MAX_SCORE);
    top.clauses = [
      { rank: 1, score: 6.8 },
      { rank: 1, score: 0.56 },
    ];
    expect(readScore(top)).toMatchObject({ scale: "rrf", meetsThreshold: true });
    expect(readScore(top).normalized).toBeCloseTo(1, 6);

    const low = match({ rule_id: "N4" }, "b", 0.02);
    low.clauses = [
      { rank: 9, score: 1 },
      { rank: 9, score: 0.2 },
    ];
    expect(readScore(low)).toMatchObject({ scale: "rrf", meetsThreshold: false });

    expect(readScore(match({ rule_id: "N1" }, "c", 0.65))).toMatchObject({ scale: "cosine", meetsThreshold: true });
    expect(readScore(match({ rule_id: "N1" }, "d", 0.59))).toMatchObject({ scale: "cosine", meetsThreshold: false });
  });

  test("rejects a weak match and records best_doc_id + best_score in considered", () => {
    const item = naughty("issue:18"); // N2, title "Nightly audit crashes on missing ledger"
    const repeat = evaluateRepeat(
      item,
      [
        outcome("y2023", []),
        outcome("y2024", [match({ title: "retry the scheduler", rule_id: "N1" }, "weak1", 0.42)]),
        outcome("y2025", [
          match({ title: "Old backlog item", rule_id: "N2" }, "weak2", 0.55),
          match({ title: "Add retry to scheduler", rule_id: "N1" }, "weak3", 0.64),
        ]),
      ],
      2026,
    );
    expect(repeat.count).toBe(1);
    expect(repeat.badge).toBe(false);
    expect(repeat.matches).toEqual([]);
    const y2025 = repeat.considered.find((entry) => entry.namespace === "y2025");
    expect(y2025).toMatchObject({ outcome: "rejected_weak", best_doc_id: "weak3" });
    expect(y2025?.reason).toContain("rule N1 ≠ N2");
  });

  test("reports rejected_other_repo when no returned match belongs to the item's repo", () => {
    const item = naughty("pr:42");
    const repeat = evaluateRepeat(
      item,
      [
        outcome("y2023", []),
        outcome("y2024", [
          match({ repo: "someone/else", title: "Add retry to the scheduler", rule_id: "N1" }, "other", 0.9),
        ]),
        outcome("y2025", []),
      ],
      2026,
    );
    expect(repeat.count).toBe(1);
    expect(repeat.considered.find((entry) => entry.namespace === "y2024")).toMatchObject({
      outcome: "rejected_other_repo",
      best_doc_id: "other",
    });
  });

  test("a failed search is considered no_match with the HTTP status, never counted", () => {
    const item = naughty("pr:42");
    const repeat = evaluateRepeat(
      item,
      [outcome("y2023", [], 500), outcome("y2024", [], 403), outcome("y2025", [])],
      2026,
    );
    expect(repeat.count).toBe(1);
    expect(repeat.considered[0]?.reason).toContain("HTTP 500");
    expect(repeat.considered[1]?.reason).toContain("HTTP 403");
  });
});
