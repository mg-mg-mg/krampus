// Live GitHub audit snapshot through the GitHub OAuth connector on the Sprites gateway.
// Public repositories only: /user/repos is requested with visibility=public and every returned
// entry must carry private === false. Private repositories never reach the ledger, the HTML or
// the evidence bundle. Used in sprite mode; MOCK=1 swaps this for fixtures/mock-github.json.

import type { GhCommit, GhForbidden, GhIssue, GhPull, GhRepo, GitHubSnapshot } from "./types.ts";
import type { GitHubGatewayClient } from "./gateway-transport.ts";

import type { FailureKind } from "./resilience.ts";

export class GitHubAdapterError extends Error {
  override name = "GitHubAdapterError";
  readonly kind: FailureKind;
  readonly status: number;

  constructor(message: string, kind: FailureKind, status: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export interface GitHubCollectOptions {
  since: string;
  maxRepos?: number;
  maxPages?: number;
  now?: () => Date;
}

/** Cap on repositories whose pulls/issues/commits are fetched (repo-level rules still see every public repo). */
export const REPO_CAP = 40;

/**
 * Anonymous (no token, no cookie) reachability check for a public GitHub permalink.
 * HEADs the github.com page itself, follows same-host redirects (a moved PR → its issue), and
 * treats a redirect to the login page as not public (403). Private repos answer 404 to anonymous
 * requests, so SV1 measures what a judge actually sees without auth.
 */
export async function checkPublicLink(url: string, fetchImpl: typeof fetch = fetch): Promise<number> {
  if (!url.startsWith("https://github.com/")) return 404;
  let current = url;
  try {
    for (let hop = 0; hop < 4; hop += 1) {
      const response = await fetchImpl(current, {
        method: "HEAD",
        redirect: "manual",
        headers: { "User-Agent": "krampus-audit" },
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status < 300 || response.status >= 400) return response.status;
      const location = response.headers.get("location");
      if (location === null) return response.status;
      const target = new URL(location, current);
      if (target.hostname !== "github.com" || target.pathname.startsWith("/login")) return 403;
      current = target.toString();
    }
    return 302;
  } catch {
    return 0;
  }
}

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

/** Maps a github.com permalink to the GitHub REST path the connector can GET (SV1 link check). */
export function githubLinkToApiPath(url: string): string | null {
  const match = url.match(/^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)(?:\/(pull|issues|commit)\/([^/\s#?]+))?\/?$/);
  if (match === null) return null;
  const owner = match[1];
  const repo = match[2];
  if (owner === undefined || repo === undefined) return null;
  const base = `/repos/${owner}/${repo}`;
  const kind = match[3];
  const ref = match[4];
  if (kind === undefined || ref === undefined) return base;
  if (kind === "pull") return `${base}/pulls/${ref}`;
  if (kind === "issues") return `${base}/issues/${ref}`;
  return `${base}/commits/${ref}`;
}

const TODO_PATTERN = /\b(TODO|FIXME|HACK)\b/;

/**
 * Finds the first added TODO/FIXME/HACK line in a commit patch and returns its new-file line number.
 * `@@ -a,b +c,d @@` hunk headers set the new-file cursor; "+" lines advance it, "-" lines do not.
 */
export function findTodoAnchor(
  files: unknown[],
): { keyword: "TODO" | "FIXME" | "HACK"; path: string; line: number } | null {
  for (const entry of files) {
    const file = asObject(entry);
    const filename = str(file?.filename);
    const patch = str(file?.patch);
    if (filename === null || patch === null) continue;
    let newLine = 0;
    for (const line of patch.split("\n")) {
      const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (hunk !== null) {
        newLine = Number(hunk[1] ?? "0");
        continue;
      }
      if (line.startsWith("\\")) continue;
      if (line.startsWith("+")) {
        const match = line.match(TODO_PATTERN);
        if (match !== null) {
          const keyword = match[1] as "TODO" | "FIXME" | "HACK";
          return { keyword, path: filename, line: newLine };
        }
        newLine += 1;
      } else if (!line.startsWith("-")) {
        newLine += 1;
      }
    }
  }
  return null;
}

export async function collectGitHubSnapshot(
  client: GitHubGatewayClient,
  options: GitHubCollectOptions,
): Promise<GitHubSnapshot> {
  const maxRepos = options.maxRepos ?? REPO_CAP;
  const maxPages = options.maxPages ?? 2;
  const forbidden: GhForbidden[] = [];
  const warnings: string[] = [];
  const identity = await client.get("/user");
  if (identity.failure_kind !== "ok" || identity.status < 200 || identity.status >= 300) {
    throw new GitHubAdapterError(
      `GitHub connector: GET /user failed — ${identity.failure_kind} (HTTP ${identity.status}). Reconnect the GitHub connector (sprite-env connectors find github) and rerun.`,
      identity.failure_kind,
      identity.status,
    );
  }
  const login = str(asObject(identity.json)?.login)?.trim();
  if (!login)
    throw new GitHubAdapterError("GitHub connector: /user returned no login", "invalid_response", identity.status);

  let exhausted = identity.rate_limit_remaining === 0;
  let unauthorized = false;
  let failed = false;
  type Target = Pick<GhRepo, "repo" | "url">;
  function skip(repo: Target, status: number) {
    forbidden.push({
      repo: repo.repo,
      type: "repo",
      url: repo.url,
      title: repo.url === "/user/repos" ? "repositories" : repo.repo,
      status,
    });
  }

  async function get(path: string, repo: Target) {
    if (failed || unauthorized || exhausted) return null;
    const result = await client.get(path);
    exhausted = result.rate_limit_remaining === 0;
    if (result.failure_kind === "ok") return result;
    failed = true;
    skip(repo, result.status);
    unauthorized = result.status === 401;
    warnings.push(
      unauthorized
        ? "github: 401 unauthorized — credential rejected"
        : `github: ${repo.repo} — ${result.failure_kind} (HTTP ${result.status})`,
    );
    return null;
  }

  async function pages(path: string, repo: Target, cap = 2) {
    const entries: unknown[] = [];
    const first = `${path}&per_page=100`;
    for (let page = 1; page <= cap; page++) {
      const response = await get(page === 1 ? first : `${first}&page=${page}`, repo);
      if (!response) break;
      const batch = asArray(response.json);
      entries.push(...batch);
      if (response.next_link === null && batch.length !== 100) break;
    }
    return entries;
  }

  const repos: GhRepo[] = [];
  const listing = { repo: "user/repos", url: "/user/repos" };
  // C1: ask GitHub for public repositories only…
  for (const entry of await pages("/user/repos?affiliation=owner&sort=pushed&visibility=public", listing, maxPages)) {
    const record = asObject(entry);
    const fullName = str(record?.full_name);
    const url = str(record?.html_url);
    if (record === null || fullName === null || url === null) continue;
    // …and double-check every entry: anything not explicitly private === false is dropped.
    if (record.private !== false) continue;
    repos.push({
      repo: fullName,
      url,
      fork: record.fork === true,
      archived: record.archived === true,
      archived_at: null,
      created_at: str(record.created_at) ?? options.since,
      pushed_at: str(record.pushed_at) ?? str(record.created_at) ?? options.since,
    });
  }

  const pulls: GhPull[] = [];
  const issues: GhIssue[] = [];
  const commits: GhCommit[] = [];

  const selected = repos.slice(0, maxRepos);
  let started = 0;
  const since = encodeURIComponent(options.since);
  for (const repo of selected) {
    if (exhausted || unauthorized) break;
    failed = false;
    started++;
    const base = `/repos/${repo.repo}`;
    for (const entry of await pages(`${base}/pulls?state=all&sort=updated&direction=desc`, repo)) {
      const record = asObject(entry);
      const number = num(record?.number);
      const title = str(record?.title);
      const url = str(record?.html_url);
      const user = asObject(record?.user);
      const createdAt = str(record?.created_at);
      if (record === null || number === null || title === null || url === null || createdAt === null) continue;
      const mergedAt = str(record.merged_at);
      const state = mergedAt !== null ? "merged" : record.state === "closed" ? "closed" : "open";
      pulls.push({
        repo: repo.repo,
        number,
        title,
        url,
        state,
        draft: record.draft === true,
        author: str(user?.login) ?? "unknown",
        created_at: createdAt,
        updated_at: str(record.updated_at) ?? createdAt,
        closed_at: str(record.closed_at),
        merged_at: mergedAt,
        closed_reason: state === "closed" ? "not_planned" : null,
        duplicate_of: null,
      });
    }

    for (const entry of await pages(`${base}/issues?state=all&since=${since}`, repo)) {
      const record = asObject(entry);
      if (record === null || record.pull_request !== undefined) continue;
      const number = num(record.number);
      const title = str(record.title);
      const url = str(record.html_url);
      const user = asObject(record.user);
      const createdAt = str(record.created_at);
      if (number === null || title === null || url === null || createdAt === null) continue;
      const state = record.state === "closed" ? "closed" : "open";
      const stateReason = str(record.state_reason);
      issues.push({
        repo: repo.repo,
        number,
        title,
        url,
        state,
        author: str(user?.login) ?? "unknown",
        created_at: createdAt,
        updated_at: str(record.updated_at) ?? createdAt,
        closed_at: str(record.closed_at),
        closed_reason: state === "closed" ? (stateReason === "not_planned" ? "not_planned" : "completed") : null,
        duplicate_of: null,
      });
    }

    for (const entry of await pages(`${base}/commits?since=${since}`, repo)) {
      const record = asObject(entry);
      const sha = str(record?.sha);
      const url = str(record?.html_url);
      const commit = asObject(record?.commit);
      const message = str(commit?.message);
      const author = asObject(commit?.author);
      const committedAt = str(author?.date);
      if (record === null || sha === null || url === null || message === null || committedAt === null) continue;
      let todo: GhCommit["todo"] = null;
      if (TODO_PATTERN.test(message)) {
        const detail = await get(`${base}/commits/${sha}`, repo);
        const files = asArray(asObject(detail?.json)?.files);
        todo = findTodoAnchor(files);
      }
      const authorLogin = str(asObject(record.author)?.login);
      commits.push({
        repo: repo.repo,
        sha,
        url,
        message,
        author: authorLogin ?? str(author?.name) ?? "unknown",
        committed_at: committedAt,
        todo,
      });
    }
  }

  if (exhausted) {
    const skipped = selected.slice(started);
    for (const repo of skipped) skip(repo, 429);
    warnings.push(`rate limit exhausted after ${started} repos — ${skipped.length} repos skipped`);
  }

  return {
    warnings,
    fetched_at: (options.now ?? (() => new Date()))().toISOString(),
    user: { login },
    repo_scope: { returned: repos.length, audited: selected.length, cap: maxRepos },
    repos,
    pulls,
    issues,
    commits,
    forbidden,
  };
}
