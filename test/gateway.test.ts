import { describe, expect, test } from "bun:test";
import { GitHubGatewayClient, SpritesPineconeTransport, parseConnectorDiscovery } from "../src/gateway-transport.ts";
import { redactGateway, redactSecrets, evidenceFileName } from "../src/recorder.ts";
import { findTodoAnchor, githubLinkToApiPath } from "../src/github-live.ts";
import { parseSearchMatches, parseUpsertDigest, parseIndexNames, searchResponseDigest } from "../src/pinecone-api.ts";
import { parseLedger } from "../src/schema.ts";
import { hashEmbed, cosine, MockPineconeTransport } from "../src/mock-pinecone.ts";
import { renderControlRoom } from "../src/render.ts";
import { FIXED_NOW, auditMock, removeRoot, tempRoot } from "./helpers.ts";

function fakeFetch(status: number, body: unknown, calls: { url: string; init: RequestInit }[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

describe("Sprites gateway transports", () => {
  test("Pinecone transport calls the gateway path with X-Pinecone-Api-Version and no Authorization header", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const transport = new SpritesPineconeTransport({
      gatewayBaseUrl: "http://sprite.internal/v1/gateway/pinecone/conn_abc123/",
      fetchImpl: fakeFetch(200, { indexes: [] }, calls),
    });
    const result = await transport.send("POST", "/indexes/krampus/namespaces/y2026/documents/search", { top_k: 5 });
    expect(result.status).toBe(200);
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.url).toBe(
      "http://sprite.internal/v1/gateway/pinecone/conn_abc123/indexes/krampus/namespaces/y2026/documents/search",
    );
    const headers = call?.init.headers as Record<string, string>;
    expect(headers["X-Pinecone-Api-Version"]).toBe("2026-10");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["Authorization"]).toBeUndefined();
    expect(headers["Api-Key"]).toBeUndefined();
    expect(JSON.stringify(call?.init)).not.toContain("api-key");
  });

  test("GitHub client GETs the connector path with an Accept header and no token", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = new GitHubGatewayClient({
      gatewayBaseUrl: "http://sprite.internal/v1/gateway/github/conn_zzz",
      fetchImpl: fakeFetch(200, { login: "mg-mg-mg" }, calls),
    });
    const result = await client.get("/user");
    expect(result.json).toEqual({ login: "mg-mg-mg" });
    expect(calls[0]?.url).toBe("http://sprite.internal/v1/gateway/github/conn_zzz/user");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["Accept"]).toBe("application/vnd.github+json");
    expect(headers["Authorization"]).toBeUndefined();
  });
});

describe("connector discovery", () => {
  test("parses sprite-env JSON output", () => {
    const raw = JSON.stringify({
      match: "connected",
      connector: { provider: "pinecone", gateway_base_url: "http://sprite.internal/v1/gateway/pinecone/conn_x" },
    });
    const discovery = parseConnectorDiscovery("pinecone", raw);
    expect(discovery.match).toBe("connected");
    expect(discovery.gatewayBaseUrl).toBe("http://sprite.internal/v1/gateway/pinecone/conn_x");
  });

  test("parses key/value text output and reports missing values", () => {
    const raw =
      'match: "restricted"\ngateway_base_url = "http://sprite.internal/v1/gateway/github/conn_y"\naccess_reason: policy';
    const discovery = parseConnectorDiscovery("github", raw);
    expect(discovery.match).toBe("restricted");
    expect(discovery.gatewayBaseUrl).toBe("http://sprite.internal/v1/gateway/github/conn_y");
    const missing = parseConnectorDiscovery("pinecone", "match: none");
    expect(missing.gatewayBaseUrl).toBeNull();
  });
});

describe("redaction", () => {
  test("redactGateway masks the connection id", () => {
    expect(redactGateway("http://sprite.internal/v1/gateway/pinecone/conn_abc123")).toBe(
      "http://sprite.internal/v1/gateway/pinecone/<connection_id>",
    );
    expect(redactGateway("http://sprite.internal/v1/gateway/github/conn_xyz/")).toBe(
      "http://sprite.internal/v1/gateway/github/<connection_id>",
    );
  });

  test("redactSecrets removes key-shaped substrings", () => {
    const text = '{"Api-Key":"pc_abcdef123456","authorization":"Bearer abc.def"}';
    const redacted = redactSecrets(text);
    expect(redacted).not.toContain("pc_abcdef123456");
    expect(redacted).not.toContain("Bearer abc.def");
  });

  test("evidence file names follow <utc>-<call_id>-<step>.json", () => {
    expect(evidenceFileName("2026-12-26T14:59:06Z", "pc-014", "documents.search")).toBe(
      "evidence/2026-12-26T14-59-06Z-pc-014-documents-search.json",
    );
  });
});

describe("pinecone response parsing", () => {
  test("parseIndexNames accepts the indexes list", () => {
    expect(parseIndexNames({ indexes: [{ name: "krampus" }, { name: "other" }] })).toEqual(["krampus", "other"]);
    expect(parseIndexNames({})).toEqual([]);
  });

  test("parseUpsertDigest reads upserted_count and usage.embed_total_tokens", () => {
    expect(parseUpsertDigest({ upserted_count: 12, usage: { embed_total_tokens: 234 } })).toEqual({
      upserted_count: 12,
      embed_total_tokens: 234,
    });
  });

  test("parseSearchMatches tolerates fields or metadata and skips malformed rows", () => {
    const matches = parseSearchMatches({
      matches: [
        {
          _id: "abc",
          _score: 0.79,
          fields: {
            title: "t",
            repo: "r",
            year: 2024,
            rule_id: "N1",
            evidence_url: "https://github.com/a/b/pull/1",
            anchor_path: null,
          },
        },
        { id: "def", score: 0.5, metadata: { title: "u", repo: "r2", year: 2025, rule_id: "N2", evidence_url: "x" } },
        { _id: 5 },
      ],
    });
    expect(matches).toHaveLength(2);
    expect(matches[0]).toEqual({
      _id: "abc",
      _score: 0.79,
      fields: {
        title: "t",
        repo: "r",
        year: 2024,
        rule_id: "N1",
        evidence_url: "https://github.com/a/b/pull/1",
        anchor_path: null,
      },
    });
    expect(matches[1]?._id).toBe("def");
    expect(searchResponseDigest(matches)).toEqual({
      match_count: 2,
      top: [
        { _id: "abc", _score: 0.79 },
        { _id: "def", _score: 0.5 },
      ],
    });
  });

  test("parseSearchMatches reads top-level fields and _clauses from the live 2026-10 response", () => {
    const matches = parseSearchMatches({
      matches: [
        {
          _id: "5e389dd8807679e5",
          _score: 0.032786883,
          _clauses: [
            { rank: 1, score: 6.41971 },
            { rank: 1, score: 0.56009364 },
          ],
          evidence_url: "https://github.com/mg-mg-mg/sample-quiet-repo",
          repo: "mg-mg-mg/sample-quiet-repo",
          rule_id: "N4",
          title: "mg-mg-mg/sample-quiet-repo",
          year: 2023.0,
        },
      ],
      namespace: "y2023",
      usage: { read_units: 1, egress_bytes: 209, embed_total_tokens: 23 },
    });
    expect(matches).toHaveLength(1);
    expect(matches[0]).toEqual({
      _id: "5e389dd8807679e5",
      _score: 0.032786883,
      clauses: [
        { rank: 1, score: 6.41971 },
        { rank: 1, score: 0.56009364 },
      ],
      fields: {
        title: "mg-mg-mg/sample-quiet-repo",
        repo: "mg-mg-mg/sample-quiet-repo",
        year: 2023,
        rule_id: "N4",
        evidence_url: "https://github.com/mg-mg-mg/sample-quiet-repo",
      },
    });
  });
});

describe("GitHub live helpers", () => {
  test("githubLinkToApiPath maps permalinks to REST paths", () => {
    expect(githubLinkToApiPath("https://github.com/mg-mg-mg/krampus/pull/42")).toBe("/repos/mg-mg-mg/krampus/pulls/42");
    expect(githubLinkToApiPath("https://github.com/mg-mg-mg/krampus/issues/18")).toBe(
      "/repos/mg-mg-mg/krampus/issues/18",
    );
    expect(githubLinkToApiPath("https://github.com/mg-mg-mg/krampus/commit/9c8d1f2a4b")).toBe(
      "/repos/mg-mg-mg/krampus/commits/9c8d1f2a4b",
    );
    expect(githubLinkToApiPath("https://github.com/mg-mg-mg/tiny-tools")).toBe("/repos/mg-mg-mg/tiny-tools");
    expect(githubLinkToApiPath("https://example.com/x")).toBeNull();
  });

  test("findTodoAnchor tracks new-file line numbers through a patch", () => {
    const patch = [
      "@@ -10,4 +10,6 @@ function sched() {",
      " const a = 1;",
      "+// TODO: retry the scheduler loop",
      " const b = 2;",
      "+const c = 3;",
      " }",
    ].join("\n");
    expect(findTodoAnchor([{ filename: "src/sched.ts", patch }])).toEqual({
      keyword: "TODO",
      path: "src/sched.ts",
      line: 11,
    });
    expect(findTodoAnchor([{ filename: "src/sched.ts", patch: "@@ -1 +1 @@\n-x\n+y" }])).toBeNull();
    expect(findTodoAnchor([{ filename: "a.ts" }])).toBeNull();
  });
});

describe("mock pinecone scoring", () => {
  test("hashEmbed is deterministic and normalised; cosine of identical vectors is 1", () => {
    const a = hashEmbed("N1 krampus retry the scheduler");
    const b = hashEmbed("N1 krampus retry the scheduler");
    expect(a).toEqual(b);
    expect(a).toHaveLength(64);
    expect(Math.abs(cosine(a, b) - 1)).toBeLessThan(1e-9);
  });

  test("documents search honours the repo filter and returns fields in include_fields order", async () => {
    const root = tempRoot();
    try {
      const dir = `${root}/mock-pinecone.json`;
      const transport = new MockPineconeTransport({ storePath: dir });
      await transport.send("POST", "/indexes", { name: "krampus" });
      await transport.send("POST", "/indexes/krampus/namespaces/y2024/documents/upsert", {
        documents: [
          {
            _id: "d1",
            title: "retry the scheduler",
            body: "N1 mg-mg-mg/krampus retry the scheduler — Open PR #17 (evidence: https://github.com/mg-mg-mg/krampus/pull/17)",
            repo: "mg-mg-mg/krampus",
            year: 2024,
            kind: "naughty",
            rule_id: "N1",
            evidence_url: "https://github.com/mg-mg-mg/krampus/pull/17",
            hash: "d1",
            status: "open",
            forgiven_count: 0,
            anchor_path: null,
          },
          {
            _id: "d2",
            title: "other repo doc",
            body: "N1 someone/else retry the scheduler",
            repo: "someone/else",
            year: 2024,
            kind: "naughty",
            rule_id: "N1",
            evidence_url: "https://github.com/someone/else/pull/1",
            hash: "d2",
            status: "open",
            forgiven_count: 0,
            anchor_path: null,
          },
        ],
      });
      const response = await transport.send("POST", "/indexes/krampus/namespaces/y2024/documents/search", {
        score_by: [
          { type: "text", fields: ["body"], query: "N1 mg-mg-mg/krampus add retry to the scheduler" },
          { type: "embed", fields: ["body"], query: "N1 mg-mg-mg/krampus add retry to the scheduler" },
        ],
        fusion: { type: "rrf", include_scores: true },
        top_k: 5,
        filter: { repo: { $eq: "mg-mg-mg/krampus" } },
        include_fields: ["title", "repo", "year", "rule_id", "evidence_url", "anchor_path"],
      });
      const matches = parseSearchMatches(response.json);
      expect(matches).toHaveLength(1);
      expect(matches[0]?._id).toBe("d1");
      expect(matches[0]?.fields.title).toBe("retry the scheduler");
      expect(matches[0]?._score).toBeGreaterThan(0);
    } finally {
      removeRoot(root);
    }
  });
});

describe("schema guard", () => {
  test("parseLedger rejects a non-v3 object and names the problem", () => {
    expect(() => parseLedger({ schema: "krampus.ledger.v2" })).toThrow("ledger.json is not krampus.ledger.v3");
  });

  test("a saved mock ledger round-trips through parseLedger", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const parsed = parseLedger(JSON.parse(JSON.stringify(result.ledger)));
      expect(parsed.receipt.hash).toBe(result.ledger.receipt.hash);
      expect(renderControlRoom(parsed)).toBe(result.html);
    } finally {
      removeRoot(root);
    }
  });
});

describe("kst rendering", () => {
  test("a UTC instant is shown in KST with data-utc", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      expect(result.ledger.receipt.issued_at).toBe("2026-12-26T14:59:00.000Z");
      expect(result.html).toContain("ISSUED 2026-12-26 23:59 KST");
      expect(result.html).toContain(`data-utc="${FIXED_NOW.toISOString()}"`);
    } finally {
      removeRoot(root);
    }
  });
});
