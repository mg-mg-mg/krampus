import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { localEmbedding } from "../src/embedding.ts";
import { GitHubGatewayClient, SpritesPineconeTransport } from "../src/gateway-transport.ts";
import { collectGitHubSnapshot, checkPublicLink, GitHubAdapterError } from "../src/github-live.ts";
import { PineconeApi } from "../src/pinecone-api.ts";
import { AdapterStatusTracker } from "../src/resilience.ts";
import { parseLedger } from "../src/schema.ts";
import { krampusPaths } from "../src/store.ts";
import type { PineconeDocument, DocumentSearchRequest } from "../src/types.ts";
import { auditMock, mockBundle, rejectionMessage, removeRoot, tempRoot } from "./helpers.ts";

const base = "https://gateway.test/connector";
function gateway(...responses: (Response | Error)[]) {
  const urls: string[] = [];
  const bodies: unknown[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    urls.push(url);
    bodies.push(typeof init.body === "string" ? JSON.parse(init.body) : null);
    const response = responses.shift();
    if (!response || response instanceof Error) throw response ?? new Error("Unexpected call");
    return response;
  }) as typeof fetch;
  return { urls, bodies, options: { gatewayBaseUrl: base, fetchImpl, sleep: async () => {} } };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers });
const user = () => json({ login: "me" });
const repos = ["a", "b"].map((name) => ({
  full_name: "me/" + name,
  html_url: "https://github.com/me/" + name,
  private: false,
}));
const since = "2023-01-01T00:00:00Z";
function github(...responses: (Response | Error)[]) {
  const { urls, options } = gateway(...responses);
  const client = new GitHubGatewayClient(options);
  return { urls, collect: (maxPages = 2) => collectGitHubSnapshot(client, { since, maxPages }) };
}

test("checkPublicLink HEADs anonymously, follows same-host redirects and rejects login redirects", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const reply = (status: number, location?: string) =>
    new Response(null, { status, headers: location === undefined ? {} : { location } });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init: init ?? {} });
    if (url.endsWith("/pull/1")) return reply(302, "https://github.com/me/a/issues/1");
    if (url.endsWith("/issues/1")) return reply(200);
    if (url.endsWith("/private")) return reply(404);
    if (url.endsWith("/login-redirect")) return reply(302, "https://github.com/login?return_to=x");
    return reply(500);
  }) as typeof fetch;
  expect(await checkPublicLink("https://github.com/me/a/pull/1", fetchImpl)).toBe(200);
  expect(await checkPublicLink("https://github.com/me/private", fetchImpl)).toBe(404);
  expect(await checkPublicLink("https://github.com/me/login-redirect", fetchImpl)).toBe(403);
  expect(await checkPublicLink("https://example.com/x", fetchImpl)).toBe(404);
  const headers = calls[0]?.init.headers as Record<string, string>;
  expect(calls[0]?.init.method).toBe("HEAD");
  expect(headers.Authorization).toBeUndefined();
  expect(headers.Cookie).toBeUndefined();
});

test("GitHub rejects a 401 once with reconnect guidance", async () => {
  const { urls, collect } = github(json({}, 401));
  const error: unknown = await collect().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(GitHubAdapterError);
  expect(error).toMatchObject({
    name: "GitHubAdapterError",
    kind: "unauthorized",
    status: 401,
    message: expect.stringContaining("Reconnect"),
  });
  expect(urls).toEqual([base + "/user"]);
});

test("GitHub requires a login", async () => {
  const error: unknown = await github(json({ login: "" }))
    .collect()
    .catch((e: unknown) => e);
  expect(error).toMatchObject({
    kind: "invalid_response",
    status: 200,
    message: "GitHub connector: /user returned no login",
  });
});

test("GitHub retries pulls and keeps them when issues are forbidden, then continues", async () => {
  const pull = { number: 1, title: "Fix", html_url: "url", created_at: since };
  const { urls, collect } = github(
    user(),
    json(repos),
    json({}, 503),
    json([pull]),
    json({}, 403),
    json([]),
    json([]),
    json([]),
  );
  const snapshot = await collect();
  expect(snapshot.pulls[0]).toMatchObject({ repo: "me/a", number: 1 });
  expect(snapshot.forbidden).toMatchObject([{ repo: "me/a", status: 403 }]);
  expect(urls[2]).toBe(urls[3]);
  expect(urls.at(-1)).toContain("me/b/commits");
});

test("GitHub stops on the last quota unit and marks skipped repositories", async () => {
  const { urls, collect } = github(user(), json(repos, 200, { "x-ratelimit-remaining": "0" }));
  const snapshot = await collect();
  expect(urls).toHaveLength(2);
  expect(snapshot.forbidden).toEqual(
    repos.map((r) => ({ repo: r.full_name, title: r.full_name, url: r.html_url, type: "repo", status: 429 })),
  );
  expect(snapshot.warnings).toContain("rate limit exhausted after 0 repos — 2 repos skipped");
});

test("GitHub stops even retries on quota exhaustion mid-repo", async () => {
  const { urls, collect } = github(user(), json(repos), json({}, 403, { "x-ratelimit-remaining": "0" }));
  expect((await collect()).forbidden.map((f) => f.status)).toEqual([403, 429]);
  expect(urls).toHaveLength(3);
});

test("GitHub continues after exhausted timeouts but stops on credential rejection", async () => {
  const timeout = new DOMException("timeout", "TimeoutError");
  const { urls, collect } = github(user(), json([...repos, ...repos]), timeout, timeout, timeout, json({}, 401));
  const snapshot = await collect();
  expect(snapshot.forbidden.map((f) => f.status)).toEqual([0, 401]);
  expect(snapshot.warnings?.[0]).toContain("timeout");
  expect(snapshot.warnings).toContain("github: 401 unauthorized — credential rejected");
  expect(urls).toHaveLength(6);
});

test("GitHub requests public repos only and drops any entry that is not explicitly private === false", async () => {
  const mixed = [
    { full_name: "me/pub", html_url: "https://github.com/me/pub", private: false },
    { full_name: "me/secret", html_url: "https://github.com/me/secret", private: true },
    { full_name: "me/unknown", html_url: "https://github.com/me/unknown" },
  ];
  const { urls, collect } = github(user(), json(mixed), json([]), json([]), json([]));
  const snapshot = await collect();
  expect(urls[1]).toBe(base + "/user/repos?affiliation=owner&sort=pushed&visibility=public&per_page=100");
  expect(snapshot.repos.map((repo) => repo.repo)).toEqual(["me/pub"]);
  expect(snapshot.repo_scope).toEqual({ returned: 1, audited: 1, cap: 40 });
  expect(urls.join(" ")).not.toContain("me/secret");
  expect(urls.join(" ")).not.toContain("me/unknown");
});

test("GitHub uses the gateway for linked pages and respects page caps", async () => {
  const page = () => json([], 200, { link: '<https://elsewhere.test/path>; rel="next"' });
  const { urls, collect } = github(user(), page(), page(), page());
  await collect(3);
  const first = base + "/user/repos?affiliation=owner&sort=pushed&visibility=public&per_page=100";
  expect(urls.slice(1)).toEqual([first, first + "&page=2", first + "&page=3"]);
  const repo = github(user(), json(repos.slice(0, 1)), page(), page(), page(), page(), page(), page());
  await repo.collect();
  expect(repo.urls).toHaveLength(8);
  for (const index of [2, 4, 6]) expect(repo.urls[index + 1]).toBe(repo.urls[index] + "&page=2");
});

let root: string;
afterEach(() => {
  if (root) removeRoot(root);
});
function pinecone(...responses: (Response | Error)[]) {
  root = tempRoot();
  const { recorder, logger } = mockBundle(root).runtime;
  const { options, bodies } = gateway(...responses);
  const transport = new SpritesPineconeTransport(options);
  const api = new PineconeApi({ transport, recorder, logger, embed: localEmbedding });
  return { api, bodies, calls: recorder.calls };
}
const docs: PineconeDocument[] = Array.from({ length: 250 }, (_, i) => ({
  _id: String(i),
  title: "Fix",
  body: "scheduler",
  repo: "me/a",
  year: 2026,
  kind: "naughty",
  rule_id: "N1",
  evidence_url: "url",
  hash: "hash",
  status: "open",
  forgiven_count: 0,
  anchor_path: null,
}));
const query: DocumentSearchRequest = {
  score_by: [{ type: "embed", fields: ["body"], query: "fix" }],
  fusion: { type: "rrf", include_scores: true },
  top_k: 5,
  filter: { repo: { $eq: "me/a" } },
  include_fields: [],
};

test("Pinecone batches documents, sums counts and usage, and records final attempts", async () => {
  const { api, calls, bodies } = pinecone(
    json({}, 503),
    ...[96, 96, 58].map((n) => json({ upserted_count: n, usage: { embed_total_tokens: n * 2 } })),
  );
  await api.upsertDocuments("y", [], "documents.upsert");
  expect(calls).toHaveLength(0);
  expect(await api.upsertDocuments("y", docs, "documents.upsert")).toMatchObject({
    upserted: 250,
    embed_total_tokens: 500,
  });
  expect(calls.map((c) => c.request_digest.documents)).toEqual([96, 96, 58]);
  expect(bodies.slice(1).map((b) => (b as { documents: unknown[] }).documents.length)).toEqual([96, 96, 58]);
  expect(calls.map((c) => [c.attempts, c.retries, c.failure_kind])).toEqual([
    [2, 1, "ok"],
    [1, 0, "ok"],
    [1, 0, "ok"],
  ]);
});

test("Pinecone retains the blocked call and sets up one vector index for batches and queries", async () => {
  const { api, calls, bodies } = pinecone(
    json({}, 403),
    json({ indexes: [] }),
    json({}, 201),
    json({ upsertedCount: 96 }),
    json({ upsertedCount: 1 }),
    json({ matches: [] }),
  );
  expect(await api.upsertDocuments("y", docs.slice(0, 97), "documents.upsert")).toMatchObject({
    transport: "vector-fallback",
    upserted: 97,
  });
  await api.search("y", query);
  expect(calls.map((c) => c.step)).toEqual([
    "documents.upsert",
    "vectors.indexes.list",
    "vectors.indexes.create",
    "vectors.upsert",
    "vectors.upsert",
    "vectors.query",
  ]);
  expect(calls[0]).toMatchObject({ http_status: 403, failure_kind: "forbidden" });
  expect(bodies[2]).toEqual({
    name: "krampus-vec",
    dimension: 512,
    metric: "cosine",
    spec: { serverless: { cloud: "aws", region: "us-east-1" } },
  });
  expect(calls[3]?.path).toBe("/indexes/krampus-vec/vectors/upsert");
  expect(calls[5]?.path).toBe("/indexes/krampus-vec/query");
  expect((bodies[5] as { vector: number[] }).vector).toHaveLength(512);
});

test("Pinecone index listing errors report the final status after retries", async () => {
  const { api, calls } = pinecone(json({}, 500), json({}, 500), json({}, 500));
  expect(await rejectionMessage(() => api.ensureIndex())).toContain(
    "Pinecone connector: GET /indexes failed — server_error (HTTP 500)",
  );
  expect(calls).toMatchObject([{ attempts: 3, http_status: 500, failure_kind: "server_error" }]);
});

test("Pinecone accepts an index creation race and records network failures as status zero", async () => {
  const network = new Error("offline");
  const { api, calls } = pinecone(json({ indexes: [] }), json({}, 409), network, network, network);
  expect(await api.ensureIndex()).toEqual({ created: false, status: 409 });
  expect((await api.search("y", query)).status).toBe(0);
  expect(calls.at(-1)).toMatchObject({ http_status: 0, attempts: 3, retries: 2, failure_kind: "network" });
});

test("Pinecone remembers failed fallback creation after a search 404", async () => {
  const { api, calls } = pinecone(json({}, 404), json({ indexes: [] }), json({}, 403));
  for (let i = 0; i < 2; i++)
    expect(await rejectionMessage(() => api.search("y", query))).toContain("POST /indexes failed");
  expect(calls).toHaveLength(3);
});

test("local embeddings are deterministic unit vectors and reject zero dimensions", () => {
  const values = localEmbedding("fix fix scheduler");
  expect(values).toEqual(localEmbedding("fix fix scheduler"));
  expect(Math.hypot(...values)).toBeCloseTo(1);
  expect(() => localEmbedding("fix", 0)).toThrow(RangeError);
});

test("adapter status never includes response text", async () => {
  const tracker = new AdapterStatusTracker("github", "oauth-connector");
  const { options } = gateway(new Response("<html>api-key</html>"));
  await new GitHubGatewayClient({ ...options, tracker, policy: { maxAttempts: 1 } }).get("/user");
  expect(tracker.snapshot().last_error).toBe("invalid_response: HTTP 200");
});

test("mock adapter summaries survive ledger JSON validation and reach OTel", async () => {
  root = tempRoot();
  const { result } = await auditMock(root);
  const { run } = parseLedger(JSON.parse(JSON.stringify(result.ledger)));
  expect(run.adapters).toMatchObject([
    { provider: "github", transport: "mock-fixture", state: "ok", requests: 0 },
    { provider: "pinecone", transport: "mock-gateway", state: "ok", requests: 17 },
  ]);
  expect(readFileSync(krampusPaths(root).otelFile, "utf8").match(/"adapter.status"/g)).toHaveLength(2);
});
