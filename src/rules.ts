// Judgment rules: N1–N4 (naughty), P1–P4 (nice) and X01–X13 (excluded — exclusion is a verdict too).
// SSOT: docs/control-room-spec.md §4.

import type {
  ExcludedCandidate,
  ExclusionCode,
  GhCommit,
  GhIssue,
  GhPull,
  GhRepo,
  GitHubSnapshot,
  Kind,
  LedgerItem,
  RepeatResult,
  RuleId,
} from "./types.ts";

export const PAST_YEARS = [2023, 2024, 2025] as const;

export const RULE_LABEL: Record<RuleId, string> = {
  N1: "Rule N1 · open PR ≥ 7 days",
  N2: "Rule N2 · idle issue ≥ 30 days",
  N3: "Rule N3 · TODO/FIXME/HACK commit",
  N4: "Rule N4 · repo dormant ≥ 90 days",
  P1: "P1 · merged PR",
  P2: "P2 · closed issue",
  P3: "P3 · new repo",
  P4: "P4 · 5+ commits",
};

export const EXCLUSION_RULE_ID: Record<ExclusionCode, string> = {
  closed_wontfix: "X01",
  closed_duplicate: "X02",
  closed_by_author: "X03",
  bot_authored: "X04",
  fork_repo: "X05",
  archived_repo: "X06",
  private_or_forbidden: "X07",
  below_threshold: "X08",
  window_outside: "X09",
  already_forgiven: "X10",
  generated_or_vendored: "X11",
  no_permalink: "X12",
  draft_pr: "X13",
};

export const N1_MIN_AGE_DAYS = 7;
export const N2_MIN_IDLE_DAYS = 30;
export const N4_MIN_DORMANT_DAYS = 90;
export const P4_MIN_COMMITS = 5;

const DAY_MS = 86_400_000;
const TODO_PATTERN = /\b(TODO|FIXME|HACK)\b/;
const GENERATED_PATH =
  /(^|\/)(node_modules|vendor|dist|build|generated|__generated__|coverage)\/|\.(min\.js|lock)$|(^|\/)(package-lock\.json|bun\.lock|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock)$/;

export interface ClassifyContext {
  auditYear: number;
  /** The instant the audit evaluates "open", "idle", "age" against. */
  asOf: Date;
  /** Wall clock for decided_at timestamps. */
  now: Date;
  login: string;
}

export interface Classification {
  items: LedgerItem[];
  excluded: ExcludedCandidate[];
}

export type SourceType = "pr" | "issue" | "commit" | "repo";

export function daysBetween(fromIso: string, to: Date): number {
  return Math.floor((to.getTime() - Date.parse(fromIso)) / DAY_MS);
}

export function utcYear(iso: string | null): number | null {
  if (iso === null) return null;
  return new Date(iso).getUTCFullYear();
}

export function isoDate(iso: string): string {
  return iso.slice(0, 10);
}

export function isBotLogin(login: string): boolean {
  return /\[bot\]$/i.test(login) || /^(dependabot|renovate|github-actions)(\[bot\])?$/i.test(login);
}

export function isGitHubPermalink(url: string): boolean {
  return /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+/.test(url);
}

export function emptyRepeat(auditYear: number): RepeatResult {
  return { count: 1, years: [auditYear], badge: false, matches: [], considered: [] };
}

export function itemId(kindPrefix: "n" | "p", repo: string, type: SourceType, ref: string): string {
  return `${kindPrefix}:${repo}:${type}:${ref}`;
}

export function excludedId(repo: string, type: SourceType, ref: string): string {
  return `x:${repo}:${type}:${ref}`;
}

interface ItemSeed {
  prefix: "n" | "p";
  repo: string;
  type: SourceType;
  ref: string;
  kind: Kind;
  rule_id: RuleId;
  title: string;
  url: string;
  anchor: { path: string; line: number } | null;
  created_at: string;
  last_activity_at: string;
  age_days: number;
  predicate: string;
  observed: Record<string, string | number | boolean>;
  threshold: Record<string, string | number>;
  verdict_reason: string;
  auditYear: number;
}

function buildItem(seed: ItemSeed): LedgerItem {
  return {
    id: itemId(seed.prefix, seed.repo, seed.type, seed.ref),
    kind: seed.kind,
    rule_id: seed.rule_id,
    repo: seed.repo,
    title: seed.title,
    evidence: {
      url: seed.url,
      anchor: seed.anchor,
      created_at: seed.created_at,
      last_activity_at: seed.last_activity_at,
      age_days: seed.age_days,
    },
    rule_check: {
      predicate: seed.predicate,
      observed: seed.observed,
      threshold: seed.threshold,
      passed: true,
    },
    verdict_reason: seed.verdict_reason,
    weight: 0,
    repeat: emptyRepeat(seed.auditYear),
    status: "open",
    forgiven: null,
    evidence_verified: null,
  };
}

function buildExcluded(
  repo: string,
  type: SourceType,
  ref: string,
  url: string,
  title: string,
  code: ExclusionCode,
  reason: string,
  decidedAt: string,
): ExcludedCandidate {
  return {
    id: excludedId(repo, type, ref),
    source: { repo, type, url, title },
    code,
    rule_id: EXCLUSION_RULE_ID[code],
    reason,
    decided_at: decidedAt,
  };
}

function closedDate(iso: string | null): string {
  return iso === null ? "an unknown date" : isoDate(iso);
}

// ---------------------------------------------------------------------------
// Pull requests
// ---------------------------------------------------------------------------

type PrVerdict = { type: "item"; item: LedgerItem } | { type: "excluded"; excluded: ExcludedCandidate } | null;

function classifyPr(pr: GhPull, ctx: ClassifyContext): PrVerdict {
  const decidedAt = ctx.now.toISOString();
  const ref = String(pr.number);
  const asOfMs = ctx.asOf.getTime();

  if (isBotLogin(pr.author)) {
    return {
      type: "excluded",
      excluded: buildExcluded(
        pr.repo,
        "pr",
        ref,
        pr.url,
        pr.title,
        "bot_authored",
        `Opened by ${pr.author} — not your promise.`,
        decidedAt,
      ),
    };
  }

  const mergedAt = pr.merged_at;
  const mergedInYear = mergedAt !== null && Date.parse(mergedAt) <= asOfMs && utcYear(mergedAt) === ctx.auditYear;
  if (mergedInYear && mergedAt !== null) {
    if (!isGitHubPermalink(pr.url)) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          pr.repo,
          "pr",
          ref,
          pr.url,
          pr.title,
          "no_permalink",
          "No permalink to cite → no receipt. Never a verdict without a link.",
          decidedAt,
        ),
      };
    }
    const age = daysBetween(pr.created_at, ctx.asOf);
    return {
      type: "item",
      item: buildItem({
        prefix: "p",
        repo: pr.repo,
        type: "pr",
        ref,
        kind: "nice",
        rule_id: "P1",
        title: pr.title,
        url: pr.url,
        anchor: null,
        created_at: pr.created_at,
        last_activity_at: mergedAt,
        age_days: age,
        predicate: "merged_at in auditYear",
        observed: { state: "merged", merged_at: mergedAt, merged_at_year: ctx.auditYear },
        threshold: { audit_year: ctx.auditYear },
        verdict_reason: `PR #${pr.number} was merged on ${isoDate(mergedAt)} — a kept promise (Rule P1).`,
        auditYear: ctx.auditYear,
      }),
    };
  }

  const closedAt = pr.closed_at;
  const closedAsOf = closedAt !== null && Date.parse(closedAt) <= asOfMs;
  const createdYear = utcYear(pr.created_at);

  if (!closedAsOf) {
    // Still open as of the evaluation instant.
    if (createdYear !== ctx.auditYear) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          pr.repo,
          "pr",
          ref,
          pr.url,
          pr.title,
          "window_outside",
          `Created on ${isoDate(pr.created_at)} — outside the ${ctx.auditYear} audit window.`,
          decidedAt,
        ),
      };
    }
    if (pr.draft) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          pr.repo,
          "pr",
          ref,
          pr.url,
          pr.title,
          "draft_pr",
          "Draft PR — still work in progress, not yet a promise.",
          decidedAt,
        ),
      };
    }
    const age = daysBetween(pr.created_at, ctx.asOf);
    if (age < N1_MIN_AGE_DAYS) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          pr.repo,
          "pr",
          ref,
          pr.url,
          pr.title,
          "below_threshold",
          `Open PR is ${age} days old — under the ${N1_MIN_AGE_DAYS}-day line (Rule N1).`,
          decidedAt,
        ),
      };
    }
    if (!isGitHubPermalink(pr.url)) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          pr.repo,
          "pr",
          ref,
          pr.url,
          pr.title,
          "no_permalink",
          "No permalink to cite → no receipt. Never a verdict without a link.",
          decidedAt,
        ),
      };
    }
    return {
      type: "item",
      item: buildItem({
        prefix: "n",
        repo: pr.repo,
        type: "pr",
        ref,
        kind: "naughty",
        rule_id: "N1",
        title: pr.title,
        url: pr.url,
        anchor: null,
        created_at: pr.created_at,
        last_activity_at: pr.updated_at,
        age_days: age,
        predicate: "state=open AND age_days>=7",
        observed: { state: "open", age_days: age },
        threshold: { min_age_days: N1_MIN_AGE_DAYS },
        verdict_reason: `Open PR #${pr.number} has waited ${age} days for review — ${age - N1_MIN_AGE_DAYS} days past the ${N1_MIN_AGE_DAYS}-day line (Rule N1).`,
        auditYear: ctx.auditYear,
      }),
    };
  }

  // Closed as of the evaluation instant.
  if (createdYear !== ctx.auditYear) {
    return {
      type: "excluded",
      excluded: buildExcluded(
        pr.repo,
        "pr",
        ref,
        pr.url,
        pr.title,
        "window_outside",
        `Created on ${isoDate(pr.created_at)} — outside the ${ctx.auditYear} audit window.`,
        decidedAt,
      ),
    };
  }
  if (pr.closed_reason === "duplicate") {
    return {
      type: "excluded",
      excluded: buildExcluded(
        pr.repo,
        "pr",
        ref,
        pr.url,
        pr.title,
        "closed_duplicate",
        `PR #${pr.number} was closed as a duplicate${pr.duplicate_of === null ? "" : ` of #${pr.duplicate_of}`} on ${closedDate(closedAt)}.`,
        decidedAt,
      ),
    };
  }
  if (pr.closed_reason === "by_author") {
    return {
      type: "excluded",
      excluded: buildExcluded(
        pr.repo,
        "pr",
        ref,
        pr.url,
        pr.title,
        "closed_by_author",
        `PR #${pr.number} was closed by its author on ${closedDate(closedAt)} — a decision, not a broken promise.`,
        decidedAt,
      ),
    };
  }
  const asNotPlanned =
    pr.closed_reason === "not_planned" || pr.closed_reason === null || pr.closed_reason === "completed";
  return {
    type: "excluded",
    excluded: buildExcluded(
      pr.repo,
      "pr",
      ref,
      pr.url,
      pr.title,
      "closed_wontfix",
      asNotPlanned
        ? `PR #${pr.number} was closed as not planned on ${closedDate(closedAt)} — a decision, not a broken promise.`
        : `PR #${pr.number} was closed without merging on ${closedDate(closedAt)} — a decision, not a broken promise.`,
      decidedAt,
    ),
  };
}

// ---------------------------------------------------------------------------
// Issues
// ---------------------------------------------------------------------------

function classifyIssue(issue: GhIssue, ctx: ClassifyContext): PrVerdict {
  const decidedAt = ctx.now.toISOString();
  const ref = String(issue.number);
  const asOfMs = ctx.asOf.getTime();

  if (isBotLogin(issue.author)) {
    return {
      type: "excluded",
      excluded: buildExcluded(
        issue.repo,
        "issue",
        ref,
        issue.url,
        issue.title,
        "bot_authored",
        `Opened by ${issue.author} — not your promise.`,
        decidedAt,
      ),
    };
  }

  const closedAt = issue.closed_at;
  const closedAsOf = closedAt !== null && Date.parse(closedAt) <= asOfMs;
  const createdYear = utcYear(issue.created_at);

  if (!closedAsOf) {
    if (createdYear !== ctx.auditYear) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          issue.repo,
          "issue",
          ref,
          issue.url,
          issue.title,
          "window_outside",
          `Created on ${isoDate(issue.created_at)} — outside the ${ctx.auditYear} audit window.`,
          decidedAt,
        ),
      };
    }
    const idleDays = daysBetween(issue.updated_at, ctx.asOf);
    if (idleDays < N2_MIN_IDLE_DAYS) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          issue.repo,
          "issue",
          ref,
          issue.url,
          issue.title,
          "below_threshold",
          `Open issue has been idle for ${idleDays} days — under the ${N2_MIN_IDLE_DAYS}-day line (Rule N2).`,
          decidedAt,
        ),
      };
    }
    if (!isGitHubPermalink(issue.url)) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          issue.repo,
          "issue",
          ref,
          issue.url,
          issue.title,
          "no_permalink",
          "No permalink to cite → no receipt. Never a verdict without a link.",
          decidedAt,
        ),
      };
    }
    const age = daysBetween(issue.created_at, ctx.asOf);
    return {
      type: "item",
      item: buildItem({
        prefix: "n",
        repo: issue.repo,
        type: "issue",
        ref,
        kind: "naughty",
        rule_id: "N2",
        title: issue.title,
        url: issue.url,
        anchor: null,
        created_at: issue.created_at,
        last_activity_at: issue.updated_at,
        age_days: age,
        predicate: "state=open AND last_activity_age_days>=30",
        observed: { state: "open", last_activity_age_days: idleDays },
        threshold: { min_idle_days: N2_MIN_IDLE_DAYS },
        verdict_reason: `Issue #${issue.number} has had no activity for ${idleDays} days — ${idleDays - N2_MIN_IDLE_DAYS} days past the ${N2_MIN_IDLE_DAYS}-day line (Rule N2).`,
        auditYear: ctx.auditYear,
      }),
    };
  }

  // Closed as of the evaluation instant.
  if (issue.closed_reason === "duplicate") {
    return {
      type: "excluded",
      excluded: buildExcluded(
        issue.repo,
        "issue",
        ref,
        issue.url,
        issue.title,
        "closed_duplicate",
        `Issue #${issue.number} was closed as a duplicate${issue.duplicate_of === null ? "" : ` of #${issue.duplicate_of}`} on ${closedDate(closedAt)}.`,
        decidedAt,
      ),
    };
  }
  if (issue.closed_reason === "by_author") {
    const sameDay = closedAt !== null && isoDate(closedAt) === isoDate(issue.created_at);
    return {
      type: "excluded",
      excluded: buildExcluded(
        issue.repo,
        "issue",
        ref,
        issue.url,
        issue.title,
        "closed_by_author",
        sameDay
          ? `Issue #${issue.number} was closed by its author the same day.`
          : `Issue #${issue.number} was closed by its author on ${closedDate(closedAt)} — a decision, not a broken promise.`,
        decidedAt,
      ),
    };
  }
  if (issue.closed_reason === "not_planned") {
    return {
      type: "excluded",
      excluded: buildExcluded(
        issue.repo,
        "issue",
        ref,
        issue.url,
        issue.title,
        "closed_wontfix",
        `Issue #${issue.number} was closed as not planned on ${closedDate(closedAt)} — a decision, not a broken promise.`,
        decidedAt,
      ),
    };
  }
  // completed
  const closedInYear = utcYear(closedAt) === ctx.auditYear;
  if (closedInYear && issue.author === ctx.login && closedAt !== null) {
    if (!isGitHubPermalink(issue.url)) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          issue.repo,
          "issue",
          ref,
          issue.url,
          issue.title,
          "no_permalink",
          "No permalink to cite → no receipt. Never a verdict without a link.",
          decidedAt,
        ),
      };
    }
    const age = daysBetween(issue.created_at, ctx.asOf);
    return {
      type: "item",
      item: buildItem({
        prefix: "p",
        repo: issue.repo,
        type: "issue",
        ref,
        kind: "nice",
        rule_id: "P2",
        title: issue.title,
        url: issue.url,
        anchor: null,
        created_at: issue.created_at,
        last_activity_at: closedAt,
        age_days: age,
        predicate: "closed_at in auditYear AND author=login",
        observed: {
          state: "closed",
          closed_at: closedAt,
          closed_at_year: ctx.auditYear,
          author: issue.author,
          login: ctx.login,
        },
        threshold: { audit_year: ctx.auditYear },
        verdict_reason: `Issue #${issue.number} was closed on ${isoDate(closedAt)} — a kept promise (Rule P2).`,
        auditYear: ctx.auditYear,
      }),
    };
  }
  if (createdYear !== ctx.auditYear) {
    return {
      type: "excluded",
      excluded: buildExcluded(
        issue.repo,
        "issue",
        ref,
        issue.url,
        issue.title,
        "window_outside",
        `Created on ${isoDate(issue.created_at)} — outside the ${ctx.auditYear} audit window.`,
        decidedAt,
      ),
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Commits (N3 / X11 / X12)
// ---------------------------------------------------------------------------

function todoInMessage(message: string): boolean {
  return TODO_PATTERN.test(message);
}

function classifyCommit(commit: GhCommit, ctx: ClassifyContext): PrVerdict {
  const committedYear = utcYear(commit.committed_at);
  if (committedYear !== ctx.auditYear) return null;
  if (!todoInMessage(commit.message)) return null;

  const decidedAt = ctx.now.toISOString();
  const ref = commit.sha.slice(0, 7) || commit.sha.slice(0, 4);
  const todo = commit.todo;
  const keyword =
    todo?.keyword ?? (commit.message.match(TODO_PATTERN)?.[1] as "TODO" | "FIXME" | "HACK" | undefined) ?? "TODO";

  if (todo !== null && GENERATED_PATH.test(todo.path)) {
    return {
      type: "excluded",
      excluded: buildExcluded(
        commit.repo,
        "commit",
        ref,
        commit.url,
        commit.message,
        "generated_or_vendored",
        `${todo.keyword} in ${todo.path} — generated text, not a promise.`,
        decidedAt,
      ),
    };
  }
  if (todo === null || !isGitHubPermalink(commit.url)) {
    return {
      type: "excluded",
      excluded: buildExcluded(
        commit.repo,
        "commit",
        ref,
        commit.url,
        commit.message,
        "no_permalink",
        "No permalink to cite → no receipt. Never a verdict without a link.",
        decidedAt,
      ),
    };
  }
  const age = daysBetween(commit.committed_at, ctx.asOf);
  const title = commit.message.split("\n")[0] ?? commit.message;
  return {
    type: "item",
    item: buildItem({
      prefix: "n",
      repo: commit.repo,
      type: "commit",
      ref,
      kind: "naughty",
      rule_id: "N3",
      title,
      url: commit.url,
      anchor: { path: todo.path, line: todo.line },
      created_at: commit.committed_at,
      last_activity_at: commit.committed_at,
      age_days: age,
      predicate: "commit_message matches /\\b(TODO|FIXME|HACK)\\b/ AND path not generated",
      observed: { keyword, path: todo.path, line: todo.line, marker_present: true, generated_or_vendored: false },
      threshold: { min_markers: 1 },
      verdict_reason: `Commit ${ref} carries a ${keyword} in ${todo.path}:${todo.line} — still open after ${age} days (Rule N3).`,
      auditYear: ctx.auditYear,
    }),
  };
}

// ---------------------------------------------------------------------------
// Repositories (N4 / P3 / P4 / X05 / X06)
// ---------------------------------------------------------------------------

function classifyRepo(repo: GhRepo, commitsInYear: number, ctx: ClassifyContext): PrVerdict {
  const decidedAt = ctx.now.toISOString();
  if (repo.fork) {
    return {
      type: "excluded",
      excluded: buildExcluded(
        repo.repo,
        "repo",
        "repo",
        repo.url,
        repo.repo,
        "fork_repo",
        "Fork — Rule N4 excludes forks on purpose.",
        decidedAt,
      ),
    };
  }
  if (repo.archived) {
    return {
      type: "excluded",
      excluded: buildExcluded(
        repo.repo,
        "repo",
        "repo",
        repo.url,
        repo.repo,
        "archived_repo",
        repo.archived_at === null
          ? "Repository is archived — a deliberate decision."
          : `Repository archived on ${isoDate(repo.archived_at)} — a deliberate decision.`,
        decidedAt,
      ),
    };
  }
  const daysSincePush = daysBetween(repo.pushed_at, ctx.asOf);
  if (daysSincePush >= N4_MIN_DORMANT_DAYS) {
    if (!isGitHubPermalink(repo.url)) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          repo.repo,
          "repo",
          "repo",
          repo.url,
          repo.repo,
          "no_permalink",
          "No permalink to cite → no receipt. Never a verdict without a link.",
          decidedAt,
        ),
      };
    }
    return {
      type: "item",
      item: buildItem({
        prefix: "n",
        repo: repo.repo,
        type: "repo",
        ref: "repo",
        kind: "naughty",
        rule_id: "N4",
        title: repo.repo,
        url: repo.url,
        anchor: null,
        created_at: repo.created_at,
        last_activity_at: repo.pushed_at,
        age_days: daysSincePush,
        predicate: "fork=false AND archived=false AND days_since_push>=90",
        observed: { fork: false, archived: false, days_since_push: daysSincePush },
        threshold: { min_dormant_days: N4_MIN_DORMANT_DAYS },
        verdict_reason: `${repo.repo} has not been pushed to in ${daysSincePush} days — ${daysSincePush - N4_MIN_DORMANT_DAYS} days past the ${N4_MIN_DORMANT_DAYS}-day line (Rule N4).`,
        auditYear: ctx.auditYear,
      }),
    };
  }
  if (utcYear(repo.created_at) === ctx.auditYear) {
    if (!isGitHubPermalink(repo.url)) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          repo.repo,
          "repo",
          "repo",
          repo.url,
          repo.repo,
          "no_permalink",
          "No permalink to cite → no receipt. Never a verdict without a link.",
          decidedAt,
        ),
      };
    }
    return {
      type: "item",
      item: buildItem({
        prefix: "p",
        repo: repo.repo,
        type: "repo",
        ref: "repo",
        kind: "nice",
        rule_id: "P3",
        title: repo.repo,
        url: repo.url,
        anchor: null,
        created_at: repo.created_at,
        last_activity_at: repo.pushed_at,
        age_days: daysBetween(repo.created_at, ctx.asOf),
        predicate: "created_at in auditYear",
        observed: { created_at: repo.created_at, created_at_year: ctx.auditYear },
        threshold: { audit_year: ctx.auditYear },
        verdict_reason: `${repo.repo} was created on ${isoDate(repo.created_at)} — a new promise (Rule P3).`,
        auditYear: ctx.auditYear,
      }),
    };
  }
  if (commitsInYear >= P4_MIN_COMMITS) {
    if (!isGitHubPermalink(repo.url)) {
      return {
        type: "excluded",
        excluded: buildExcluded(
          repo.repo,
          "repo",
          "repo",
          repo.url,
          repo.repo,
          "no_permalink",
          "No permalink to cite → no receipt. Never a verdict without a link.",
          decidedAt,
        ),
      };
    }
    return {
      type: "item",
      item: buildItem({
        prefix: "p",
        repo: repo.repo,
        type: "repo",
        ref: "repo",
        kind: "nice",
        rule_id: "P4",
        title: repo.repo,
        url: repo.url,
        anchor: null,
        created_at: repo.created_at,
        last_activity_at: repo.pushed_at,
        age_days: daysBetween(repo.created_at, ctx.asOf),
        predicate: "commits_in_audit_year>=5",
        observed: { commits_in_audit_year: commitsInYear },
        threshold: { min_commits: P4_MIN_COMMITS },
        verdict_reason: `${repo.repo} received ${commitsInYear} commits in ${ctx.auditYear} — a kept promise (Rule P4).`,
        auditYear: ctx.auditYear,
      }),
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Whole snapshot
// ---------------------------------------------------------------------------

function pushVerdict(target: Classification, verdict: PrVerdict): void {
  if (verdict === null) return;
  if (verdict.type === "item") target.items.push(verdict.item);
  else target.excluded.push(verdict.excluded);
}

/**
 * Evaluates every candidate in the snapshot against the audit window `ctx.auditYear`.
 * The same function reconstructs past-year receipts by moving `asOf` to that year's end.
 */
export function classifySnapshot(snapshot: GitHubSnapshot, ctx: ClassifyContext): Classification {
  const result: Classification = { items: [], excluded: [] };

  for (const pr of snapshot.pulls) pushVerdict(result, classifyPr(pr, ctx));
  for (const issue of snapshot.issues) pushVerdict(result, classifyIssue(issue, ctx));

  const commitsByRepoYear = new Map<string, number>();
  for (const commit of snapshot.commits) {
    if (utcYear(commit.committed_at) === ctx.auditYear) {
      commitsByRepoYear.set(commit.repo, (commitsByRepoYear.get(commit.repo) ?? 0) + 1);
    }
    pushVerdict(result, classifyCommit(commit, ctx));
  }

  for (const repo of snapshot.repos) {
    pushVerdict(result, classifyRepo(repo, commitsByRepoYear.get(repo.repo) ?? 0, ctx));
  }

  for (const forbidden of snapshot.forbidden) {
    result.excluded.push(
      buildExcluded(
        forbidden.repo,
        forbidden.type,
        `forbidden-${forbidden.url}`,
        forbidden.url,
        forbidden.title,
        "private_or_forbidden",
        `Not visible through the GitHub connector (${forbidden.status}). Not counted.`,
        ctx.now.toISOString(),
      ),
    );
  }

  result.items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  result.excluded.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return result;
}

/** Reconstructs the naughty receipts of a past year (used to backfill y2023..y2025 namespaces). */
export function classifyPastYear(snapshot: GitHubSnapshot, year: number, login: string, now: Date): LedgerItem[] {
  const asOf = new Date(Date.UTC(year, 11, 31, 23, 59, 59));
  const classification = classifySnapshot(snapshot, { auditYear: year, asOf, now, login });
  return classification.items.filter((item) => item.kind === "naughty");
}

/**
 * Re-evaluates an item's rule_check from its own observed + threshold values (SV2).
 * Returns true when the recorded verdict still holds.
 */
export function recheckRuleCheck(
  ruleId: RuleId,
  observed: Record<string, string | number | boolean>,
  threshold: Record<string, string | number>,
): boolean {
  const num = (value: string | number | boolean | undefined): number =>
    typeof value === "number" ? value : Number(value);
  switch (ruleId) {
    case "N1":
      return observed.state === "open" && num(observed.age_days) >= num(threshold.min_age_days);
    case "N2":
      return observed.state === "open" && num(observed.last_activity_age_days) >= num(threshold.min_idle_days);
    case "N3":
      return (
        observed.marker_present === true && observed.generated_or_vendored === false && num(threshold.min_markers) <= 1
      );
    case "N4":
      return (
        observed.fork === false &&
        observed.archived === false &&
        num(observed.days_since_push) >= num(threshold.min_dormant_days)
      );
    case "P1":
      return observed.state === "merged" && num(observed.merged_at_year) === num(threshold.audit_year);
    case "P2":
      return (
        observed.state === "closed" &&
        num(observed.closed_at_year) === num(threshold.audit_year) &&
        observed.author === observed.login
      );
    case "P3":
      return num(observed.created_at_year) === num(threshold.audit_year);
    case "P4":
      return num(observed.commits_in_audit_year) >= num(threshold.min_commits);
    default:
      return false;
  }
}

/** Convenience: the source type of an item id ("n:repo:pr:42" -> "pr"). */
export function sourceTypeOfId(id: string): SourceType {
  const parts = id.split(":");
  const type = parts[2];
  if (type === "pr" || type === "issue" || type === "commit" || type === "repo") return type;
  return "repo";
}
