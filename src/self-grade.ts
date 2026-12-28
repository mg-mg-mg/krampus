// Self-grading SV1–SV8: every check is a measured value, never a stamp.
// SSOT: docs/control-room-spec.md §5.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Ledger, LedgerItem, SelfCheck, SelfVerification } from "./types.ts";
import { receiptHashOf } from "./canonical.ts";
import { recheckRuleCheck } from "./rules.ts";
import { extractNumbers } from "./text.ts";
import { FORMULA_CONSTANTS, NEATNESS, RULE_PRIORITY, recencyOf } from "./resurrection.ts";

/**
 * Calls recorded by the ledger's current run. `run.call_ids` is written by every audit and forgive
 * run; ledgers from before that field fall back to calls at or after `run.started_at`.
 * Earlier runs are history and are not graded by SV6.
 */
export function runCalls(ledger: Ledger): Ledger["pinecone_calls"] {
  const ids = ledger.run.call_ids;
  if (ids !== undefined) {
    const wanted = new Set(ids);
    return ledger.pinecone_calls.filter((call) => wanted.has(call.call_id));
  }
  const started = Date.parse(ledger.run.started_at);
  return ledger.pinecone_calls.filter((call) => Date.parse(call.at) >= started);
}

/** Calls from earlier runs (not graded). */
export function historyCalls(ledger: Ledger): Ledger["pinecone_calls"] {
  const current = new Set(runCalls(ledger).map((call) => call.call_id));
  return ledger.pinecone_calls.filter((call) => !current.has(call.call_id));
}

export interface SelfGradeInput {
  ledger: Ledger;
  /** Rendered Control Room HTML (SV7 scans it for secret-shaped strings). */
  html: string;
  /** When set, SV6 also checks that each call's evidence file exists on disk. */
  evidenceDir?: string;
  now: Date;
}

const OK_LINK_STATUS = new Set([200, 206, 301, 302]);
const SECRET_PATTERNS: RegExp[] = [/api-key/i, /authorization/i, /PINECONE_API_KEY/, /\bconn_[a-z0-9]/i];

function check(
  id: SelfCheck["id"],
  name: string,
  method: string,
  threshold: string,
  passed: boolean,
  detail: string,
  numerator?: number,
  denominator?: number,
): SelfCheck {
  const result: SelfCheck = { id, name, method, threshold, passed, detail };
  if (numerator !== undefined) result.numerator = numerator;
  if (denominator !== undefined) result.denominator = denominator;
  return result;
}

function sv1(ledger: Ledger): SelfCheck {
  const total = ledger.items.length;
  const good = ledger.items.filter(
    (item) => item.evidence_verified !== null && OK_LINK_STATUS.has(item.evidence_verified.http_status),
  ).length;
  const ratio = total === 0 ? 0 : good / total;
  const percent = total === 0 ? 0 : Math.round(ratio * 100);
  return check(
    "SV1",
    "evidence_link_survival",
    "anonymous HEAD on each item's evidence URL (github.com, without auth — no token, no cookie); 200/206/301/302 counts as reachable",
    "public reachable / items >= 0.95",
    total > 0 && ratio >= 0.95,
    `Evidence links: ${good}/${total} reachable (${percent}%)`,
    good,
    total,
  );
}

function sv2(ledger: Ledger): SelfCheck {
  const naughty = ledger.items.filter((item) => item.kind === "naughty");
  const failures = naughty.filter(
    (item) => !recheckRuleCheck(item.rule_id, item.rule_check.observed, item.rule_check.threshold),
  );
  return check(
    "SV2",
    "rule_false_positive_recheck",
    "re-evaluate every naughty item's rule_check predicate from its own observed + threshold values",
    "false positives == 0",
    naughty.length > 0 && failures.length === 0,
    `Rule re-check: ${failures.length} false positives / ${naughty.length}`,
    failures.length,
    naughty.length,
  );
}

function sv3(ledger: Ledger): SelfCheck {
  const recomputed = receiptHashOf(ledger.ledger_version, ledger.items, ledger.excluded);
  const passed = recomputed === ledger.receipt.hash;
  const short = ledger.receipt.hash.length > 16 ? `${ledger.receipt.hash.slice(0, 19)}…` : ledger.receipt.hash;
  return check(
    "SV3",
    "receipt_hash_reproducible",
    "recompute sha256 over the canonical receipt payload (§3-5) and compare with receipt.hash",
    "recomputed == receipt.hash",
    passed,
    passed
      ? `Receipt hash: reproducible (${short})`
      : `Receipt hash: MISMATCH (want ${short}, got ${recomputed.slice(0, 19)}…)`,
  );
}

function sv4(ledger: Ledger): SelfCheck {
  const total = ledger.excluded.length;
  const good = ledger.excluded.filter(
    (entry) => entry.code.length > 0 && entry.reason.trim().length > 0 && entry.source.url.trim().length > 0,
  ).length;
  return check(
    "SV4",
    "exclusion_has_reason",
    "every excluded candidate must carry a code, a reason and a source URL",
    "excluded with code + reason + url == all",
    total === 0 || good === total,
    `Exclusions: ${good}/${total} with a reason`,
    good,
    total,
  );
}

function sv5(ledger: Ledger): SelfCheck {
  const badgeItems = ledger.items.filter((item) => item.repeat.badge);
  const good = badgeItems.filter((item) =>
    item.repeat.matches.every((match) => {
      const call = ledger.pinecone_calls.find((candidate) => candidate.call_id === match.call_id);
      if (call === undefined) return false;
      const isSearch = call.step === "documents.search" || call.step === "vectors.query";
      if (!isSearch || call.http_status !== 200) return false;
      return (call.response_digest.top ?? []).some((entry) => entry._id === match.doc_id);
    }),
  ).length;
  if (badgeItems.length === 0) {
    const searched = new Set(
      ledger.pinecone_calls
        .filter((call) => call.step === "documents.search" || call.step === "vectors.query")
        .map((call) => call.request_digest.namespace ?? "unknown"),
    );
    return check(
      "SV5",
      "repeat_backed_by_match",
      "each badge item's matches must point to an HTTP 200 search call whose response top[] contains the doc _id",
      "badge items backed / badge items == all (and ≥ 1 badge item)",
      false,
      `no repeat offender to back (searched ${searched.size} of 3 past namespaces)`,
      0,
      0,
    );
  }
  return check(
    "SV5",
    "repeat_backed_by_match",
    "each badge item's matches must point to an HTTP 200 search call whose response top[] contains the doc _id",
    "badge items backed / badge items == all",
    good === badgeItems.length,
    `Repeat offender: ${good}/${badgeItems.length} badge items backed by Pinecone search matches`,
    good,
    badgeItems.length,
  );
}

function sv6(ledger: Ledger, evidenceDir: string | undefined): SelfCheck {
  // Grade this run's calls only; earlier runs stay in the ledger as history (not graded).
  const calls = runCalls(ledger);
  const fileExists = (call: Ledger["pinecone_calls"][number]): boolean => {
    if (evidenceDir === undefined) return true;
    return existsSync(join(evidenceDir, call.evidence_file.replace(/^evidence\//, "")));
  };
  const good = calls.filter(
    (call) => call.http_status >= 200 && call.http_status < 300 && call.evidence_file.length > 0 && fileExists(call),
  ).length;
  const hasUpsert = calls.some(
    (call) =>
      call.step === "documents.upsert" || call.step === "vectors.upsert" || call.step === "documents.upsert.forgive",
  );
  const hasSearch = calls.some((call) => call.step === "documents.search" || call.step === "vectors.query");
  const forgiveRun = ledger.run.trigger === "forgive";
  const passed = calls.length > 0 && good === calls.length && hasUpsert && (forgiveRun || hasSearch);
  return check(
    "SV6",
    "pinecone_calls_captured",
    forgiveRun
      ? "this run's gateway calls (the forgive upsert) are HTTP 2xx with an evidence_file on disk; earlier runs are history, not graded"
      : "every gateway call of this run is HTTP 2xx with an evidence_file on disk, and the run has ≥ 1 upsert and ≥ 1 search; earlier runs are history, not graded",
    forgiveRun
      ? "2xx calls with evidence / this-run calls == all (≥ 1 upsert)"
      : "2xx calls with evidence / this-run calls == all (≥ 1 upsert, ≥ 1 search)",
    passed,
    `Pinecone gateway: ${good}/${calls.length} calls captured (HTTP 2xx, this run)`,
    good,
    calls.length,
  );
}

function sv7(ledger: Ledger, html: string): SelfCheck {
  const haystack = `${JSON.stringify(ledger)}\n${html}`;
  let hits = 0;
  for (const pattern of SECRET_PATTERNS) {
    const matches = haystack.match(
      new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`),
    );
    hits += matches?.length ?? 0;
  }
  return check(
    "SV7",
    "no_secret_in_output",
    "scan ledger JSON + rendered HTML for credential-shaped strings (key headers, auth headers, env key names, connection ids)",
    "secret pattern hits == 0",
    hits === 0,
    `Secrets found: ${hits}`,
    hits,
  );
}

function derivedFromRule(item: LedgerItem): number[] {
  const num = (value: string | number | boolean | undefined): number =>
    typeof value === "number" ? value : Number(value);
  const observed = item.rule_check.observed;
  const threshold = item.rule_check.threshold;
  switch (item.rule_id) {
    case "N1":
      return [num(observed.age_days) - num(threshold.min_age_days)];
    case "N2":
      return [num(observed.last_activity_age_days) - num(threshold.min_idle_days)];
    case "N4":
      return [num(observed.days_since_push) - num(threshold.min_dormant_days)];
    default:
      return [];
  }
}

function allowedNumbersForItem(item: LedgerItem): Set<string> {
  // ISO dates are allowed in copy as YYYY-MM-DD; slice off the "T..." tail so the day token is complete.
  const dateTokens: string[] = [item.evidence.created_at.slice(0, 10), item.evidence.last_activity_at.slice(0, 10)];
  for (const value of Object.values(item.rule_check.observed)) {
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) dateTokens.push(value.slice(0, 10));
  }
  const facts = {
    id: item.id,
    repo: item.repo,
    title: item.title,
    evidence: item.evidence,
    rule_check: item.rule_check,
    repeat: item.repeat,
    forgiven: item.forgiven,
    weight: item.weight,
    status: item.status,
    derived: derivedFromRule(item),
    dates: dateTokens,
  };
  return new Set(extractNumbers(JSON.stringify(facts)));
}

function sv8(ledger: Ledger, now: Date): SelfCheck {
  const violations: string[] = [];
  let checked = 0;
  const scan = (field: string, text: string, allowed: Set<string>): void => {
    for (const number of extractNumbers(text)) {
      checked += 1;
      if (!allowed.has(number)) violations.push(`${field}: ${number}`);
    }
  };

  const allowedByItem = new Map<string, Set<string>>();
  for (const item of ledger.items) {
    const allowed = allowedNumbersForItem(item);
    allowedByItem.set(item.id, allowed);
    scan(`${item.id}.verdict_reason`, item.verdict_reason, allowed);
  }

  const plan = ledger.resurrection;
  if (plan !== null) {
    const item = ledger.items.find((candidate) => candidate.id === plan.item_id);
    if (item === undefined) {
      violations.push(`resurrection.item_id: ${plan.item_id} not in items`);
    } else {
      const allowed = new Set(allowedByItem.get(item.id) ?? []);
      const derived = JSON.stringify([
        recencyOf(item, now),
        NEATNESS[item.rule_id],
        RULE_PRIORITY[item.rule_id],
        item.weight,
        plan.score,
        plan.steps.map((step) => ({ order: step.order, minutes: step.minutes })),
        plan.cited_doc_ids,
        plan.item_id,
        ...FORMULA_CONSTANTS.map(Number),
      ]);
      for (const number of extractNumbers(derived)) allowed.add(number);
      scan("resurrection.score_formula", plan.score_formula, allowed);
      scan("resurrection.why", plan.why, allowed);
      for (const step of plan.steps) {
        scan(`resurrection.steps[${step.order}].title`, step.title, allowed);
        scan(`resurrection.steps[${step.order}].detail`, step.detail, allowed);
      }
      scan("resurrection.issue_draft.title", plan.issue_draft.title, allowed);
      scan("resurrection.issue_draft.body", plan.issue_draft.body, allowed);
    }
  }

  return check(
    "SV8",
    "copy_matches_ledger",
    "extract numeric tokens from verdict_reason + resurrection copy and require each one to exist in the item's ledger facts",
    "numbers outside the ledger == 0",
    violations.length === 0,
    violations.length === 0
      ? `Copy vs ledger: 0 numbers outside the ledger (${checked} tokens checked)`
      : `Copy vs ledger: ${violations.length} numbers outside the ledger — ${violations.slice(0, 12).join("; ")}`,
    violations.length,
    checked,
  );
}

export function computeSelfVerification(input: SelfGradeInput): SelfVerification {
  const { ledger, html, evidenceDir, now } = input;
  const checks: SelfCheck[] = [
    sv1(ledger),
    sv2(ledger),
    sv3(ledger),
    sv4(ledger),
    sv5(ledger),
    sv6(ledger, evidenceDir),
    sv7(ledger, html),
    sv8(ledger, now),
  ];
  const passed = checks.filter((entry) => entry.passed).length;
  const total = checks.length;
  return {
    computed_at: now.toISOString(),
    checks,
    passed,
    total,
    headline: passed === total ? `SELF-GRADE ${passed}/${total} PASS` : `SELF-GRADE ${passed}/${total} — FAIL`,
  };
}
