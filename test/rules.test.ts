import { describe, expect, test } from "bun:test";
import { classifyPastYear, classifySnapshot, daysBetween, isBotLogin, recheckRuleCheck } from "../src/rules.ts";
import { loadSnapshotFixture } from "../src/mock-runtime.ts";
import { FIXED_NOW } from "./helpers.ts";

const snapshot = loadSnapshotFixture();
const context = { auditYear: 2026, asOf: FIXED_NOW, now: FIXED_NOW, login: "mg-mg-mg" };

describe("classifySnapshot (2026 window)", () => {
  const result = classifySnapshot(snapshot, context);
  const naughty = result.items.filter((item) => item.kind === "naughty");
  const nice = result.items.filter((item) => item.kind === "nice");

  test("finds the four naughty receipts (N1–N4) with the documented ages", () => {
    expect(naughty.map((item) => item.id).sort()).toEqual([
      "n:mg-mg-mg/krampus:commit:9c8d1f2",
      "n:mg-mg-mg/krampus:issue:18",
      "n:mg-mg-mg/krampus:pr:42",
      "n:mg-mg-mg/tiny-tools:repo:repo",
    ]);
    const byRule = new Map(naughty.map((item) => [item.rule_id, item]));
    expect(byRule.get("N1")?.evidence.age_days).toBe(54);
    expect(byRule.get("N2")?.rule_check.observed.last_activity_age_days).toBe(41);
    expect(byRule.get("N3")?.evidence.age_days).toBe(63);
    expect(byRule.get("N4")?.evidence.age_days).toBe(104);
  });

  test("writes verdict reasons that cite rule, measurement and threshold", () => {
    const byRule = new Map(naughty.map((item) => [item.rule_id, item]));
    expect(byRule.get("N1")?.verdict_reason).toBe(
      "Open PR #42 has waited 54 days for review — 47 days past the 7-day line (Rule N1).",
    );
    expect(byRule.get("N2")?.verdict_reason).toBe(
      "Issue #18 has had no activity for 41 days — 11 days past the 30-day line (Rule N2).",
    );
    expect(byRule.get("N3")?.verdict_reason).toBe(
      "Commit 9c8d1f2 carries a TODO in src/sched.ts:118 — still open after 63 days (Rule N3).",
    );
    expect(byRule.get("N4")?.verdict_reason).toBe(
      "mg-mg-mg/tiny-tools has not been pushed to in 104 days — 14 days past the 90-day line (Rule N4).",
    );
  });

  test("records the N3 anchor path:line", () => {
    const n3 = result.items.find((item) => item.rule_id === "N3");
    expect(n3?.evidence.anchor).toEqual({ path: "src/sched.ts", line: 118 });
  });

  test("finds the four nice receipts (P1–P4)", () => {
    expect(nice.map((item) => item.rule_id).sort()).toEqual(["P1", "P2", "P3", "P4"]);
    expect(nice.map((item) => item.id).sort()).toEqual([
      "p:mg-mg-mg/krampus:issue:7",
      "p:mg-mg-mg/krampus:pr:30",
      "p:mg-mg-mg/ml-notes:repo:repo",
      "p:mg-mg-mg/santa-cli:repo:repo",
    ]);
  });

  test("keeps every excluded candidate with code X01–X13 (no X10 until a forgive)", () => {
    expect(result.excluded.length).toBe(18);
    const codes = new Set(result.excluded.map((entry) => entry.rule_id));
    for (const code of ["X01", "X02", "X03", "X04", "X05", "X06", "X07", "X08", "X09", "X11", "X12", "X13"]) {
      expect(codes.has(code)).toBe(true);
    }
    expect(codes.has("X10")).toBe(false);
    for (const entry of result.excluded) {
      expect(entry.reason.length).toBeGreaterThan(0);
      expect(entry.source.url.length).toBeGreaterThan(0);
    }
  });

  test("X01/X13/X09 wording matches the spec examples", () => {
    const byCode = (code: string) => result.excluded.find((entry) => entry.code === code);
    expect(byCode("closed_wontfix")?.reason).toBe(
      "PR #41 was closed as not planned on 2026-03-02 — a decision, not a broken promise.",
    );
    expect(byCode("draft_pr")?.reason).toBe("Draft PR — still work in progress, not yet a promise.");
    expect(
      result.excluded.some((entry) => entry.reason === "Created on 2025-12-28 — outside the 2026 audit window."),
    ).toBe(true);
    expect(byCode("generated_or_vendored")?.reason).toContain("TODO in node_modules/left-pad/index.js");
    expect(byCode("closed_duplicate")?.reason).toBe("Issue #9 was closed as a duplicate of #4 on 2026-02-03.");
  });

  test("every naughty and nice item passes its own rule re-check (SV2 input)", () => {
    for (const item of result.items) {
      expect(recheckRuleCheck(item.rule_id, item.rule_check.observed, item.rule_check.threshold)).toBe(true);
    }
  });

  test("a forged observed value fails the re-check", () => {
    const n1 = naughty.find((item) => item.rule_id === "N1");
    expect(n1).toBeDefined();
    if (n1 === undefined) return;
    expect(recheckRuleCheck("N1", { ...n1.rule_check.observed, age_days: 3 }, n1.rule_check.threshold)).toBe(false);
  });
});

describe("classifyPastYear (backfill for y2023..y2025)", () => {
  test("2024 reconstructs the open PR #17 and the src/sched.ts TODO commit", () => {
    const items = classifyPastYear(snapshot, 2024, "mg-mg-mg", FIXED_NOW);
    expect(items.map((item) => `${item.rule_id}:${item.id}`).sort()).toEqual([
      "N1:n:mg-mg-mg/krampus:pr:17",
      "N3:n:mg-mg-mg/krampus:commit:aa11bb2",
    ]);
    const n3 = items.find((item) => item.rule_id === "N3");
    expect(n3?.evidence.anchor).toEqual({ path: "src/sched.ts", line: 90 });
  });

  test("2025 reconstructs PR #31 (N1) and issue #21 (N2)", () => {
    const items = classifyPastYear(snapshot, 2025, "mg-mg-mg", FIXED_NOW);
    expect(items.map((item) => `${item.rule_id}:${item.id}`).sort()).toEqual([
      "N1:n:mg-mg-mg/krampus:pr:31",
      "N2:n:mg-mg-mg/krampus:issue:21",
    ]);
  });

  test("2023 has no receipts", () => {
    expect(classifyPastYear(snapshot, 2023, "mg-mg-mg", FIXED_NOW)).toEqual([]);
  });
});

describe("small helpers", () => {
  test("daysBetween floors partial days", () => {
    expect(daysBetween("2026-11-02T08:00:00Z", FIXED_NOW)).toBe(54);
    expect(daysBetween("2026-12-26T14:59:00Z", FIXED_NOW)).toBe(0);
  });

  test("isBotLogin recognises dependabot and [bot] logins", () => {
    expect(isBotLogin("dependabot[bot]")).toBe(true);
    expect(isBotLogin("renovate[bot]")).toBe(true);
    expect(isBotLogin("mg-mg-mg")).toBe(false);
  });
});
