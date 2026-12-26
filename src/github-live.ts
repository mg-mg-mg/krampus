// Live GitHub audit snapshot through the GitHub OAuth connector on the Sprites gateway.
// Public activity only: /user, owned repos, pulls, issues and commits since 2023.
// Used in sprite mode; MOCK=1 swaps this for fixtures/mock-github.json.

import type { GhCommit, GhForbidden, GhIssue, GhPull, GhRepo, GitHubSnapshot } from "./types.ts";
import type { GitHubGatewayClient } from "./gateway-transport.ts";

export interface GitHubCollectOptions {
  since: string;
  maxRepos?: number;
  maxPages?: number;
  now?: () => Date;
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
  const maxRepos = options.maxRepos ?? 40;
  const maxPages = options.maxPages ?? 2;
  const forbidden: GhForbidden[] = [];

  const userResponse = await client.get("/user");
  const userRecord = asObject(userResponse.json);
  const login = str(userRecord?.login) ?? "";

  const repos: GhRepo[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const response = await client.get(`/user/repos?type=owner&sort=pushed&per_page=100&page=${page}`);
    if (response.status === 403) {
      forbidden.push({ repo: "user/repos", type: "repo", url: "/user/repos", title: "repositories", status: 403 });
      break;
    }
    const batch = asArray(response.json);
    for (const entry of batch) {
      const record = asObject(entry);
      const fullName = str(record?.full_name);
      const url = str(record?.html_url);
      if (record === null || fullName === null || url === null) continue;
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
    if (batch.length < 100) break;
  }

  const pulls: GhPull[] = [];
  const issues: GhIssue[] = [];
  const commits: GhCommit[] = [];

  for (const repo of repos.slice(0, maxRepos)) {
    const pullResponse = await client.get(
      `/repos/${repo.repo}/pulls?state=all&sort=updated&direction=desc&per_page=100`,
    );
    if (pullResponse.status === 403) {
      forbidden.push({ repo: repo.repo, type: "repo", url: repo.url, title: repo.repo, status: 403 });
      continue;
    }
    for (const entry of asArray(pullResponse.json)) {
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

    const issueResponse = await client.get(
      `/repos/${repo.repo}/issues?state=all&since=${encodeURIComponent(options.since)}&per_page=100`,
    );
    if (issueResponse.status !== 403) {
      for (const entry of asArray(issueResponse.json)) {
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
    }

    const commitResponse = await client.get(
      `/repos/${repo.repo}/commits?since=${encodeURIComponent(options.since)}&per_page=100`,
    );
    if (commitResponse.status === 403) continue;
    for (const entry of asArray(commitResponse.json)) {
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
        const detail = await client.get(`/repos/${repo.repo}/commits/${sha}`);
        const files = asArray(asObject(detail.json)?.files);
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

  return {
    fetched_at: (options.now ?? (() => new Date()))().toISOString(),
    user: { login },
    repos,
    pulls,
    issues,
    commits,
    forbidden,
  };
}
