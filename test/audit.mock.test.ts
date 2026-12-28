import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runAudit } from "../src/audit.ts";
import { renderControlRoom } from "../src/render.ts";
import { parseLedger } from "../src/schema.ts";
import { krampusPaths, readLedgerFile } from "../src/store.ts";
import { FIXED_NOW, auditMock, mockBundle, rejectionMessage, removeRoot, tempRoot } from "./helpers.ts";

describe("mock audit end to end", () => {
  test("writes ledger.json, public/index.html, evidence digests, calls.jsonl and logs/otel.jsonl", async () => {
    const root = tempRoot();
    try {
      await auditMock(root);
      const paths = krampusPaths(root);

      expect(existsSync(paths.ledgerFile)).toBe(true);
      expect(existsSync(join(paths.publicDir, "index.html"))).toBe(true);
      expect(existsSync(join(paths.evidenceDir, "calls.jsonl"))).toBe(true);
      expect(existsSync(paths.otelFile)).toBe(true);

      const ledger = parseLedger(JSON.parse(readFileSync(paths.ledgerFile, "utf8")));
      expect(ledger.schema).toBe("krampus.ledger.v3");
      expect(ledger.ledger_version).toBe(1);
      expect(ledger.run.sprite).toBe("mock-local");
      expect(ledger.run.trigger).toBe("manual");
      expect(ledger.ruleset.version).toBe("2026.12.1");
      expect(ledger.receipt.counts).toEqual({ naughty: 4, nice: 4, excluded: 18, forgiven: 0, repeat_offenders: 2 });
      expect(ledger.receipt.repeat_badge).toEqual({
        item_id: "n:mg-mg-mg/krampus:pr:42",
        count: 3,
        label: "REPEAT OFFENDER ×3",
      });
      expect(ledger.receipt.id).toBe("receipt-2026-12-26");
      expect(ledger.receipt.issued_at).toBe("2026-12-26T14:59:00.000Z");
      expect(ledger.run.next_run_at).toBe("2026-12-27T14:59:00.000Z");
      expect(ledger.run.id).toBe("run-20261226-2359");

      // the PR #42 receipt is the ×3 repeat offender with 2 adopted matches + 1 considered rejection
      const pr42 = ledger.items.find((item) => item.id === "n:mg-mg-mg/krampus:pr:42");
      expect(pr42?.repeat.count).toBe(3);
      expect(pr42?.repeat.years).toEqual([2024, 2025, 2026]);
      expect(pr42?.repeat.matches.map((match) => match.namespace)).toEqual(["y2024", "y2025"]);
      expect(pr42?.repeat.considered.map((entry) => entry.namespace)).toEqual(["y2023"]);
      expect(pr42?.weight).toBe(0.818);

      // the N3 commit is a ×2 repeat offender backed by the same_repo_file anchor
      const commit = ledger.items.find((item) => item.id === "n:mg-mg-mg/krampus:commit:9c8d1f2");
      expect(commit?.repeat.count).toBe(2);
      expect(commit?.repeat.matches[0]?.anchor).toBe("same_repo_file");

      // resurrection plan targets PR #42 and cites both past receipts, draft only
      expect(ledger.resurrection?.item_id).toBe("n:mg-mg-mg/krampus:pr:42");
      expect(ledger.resurrection?.steps).toHaveLength(3);
      expect(ledger.resurrection?.steps.every((step) => step.minutes === 30)).toBe(true);
      expect(ledger.resurrection?.issue_draft.created).toBe(false);
      expect(ledger.resurrection?.cited_doc_ids).toHaveLength(2);
      expect(ledger.resurrection?.issue_draft.title).toBe("Resurrect: Add retry to the scheduler");

      // pinecone calls: list, create, 3 upserts (y2024, y2025, y2026), 12 searches
      expect(ledger.pinecone_calls).toHaveLength(17);
      expect(ledger.pinecone_calls.map((call) => call.step)).toEqual([
        "indexes.list",
        "indexes.create",
        "documents.upsert",
        "documents.upsert",
        "documents.upsert",
        "documents.search",
        "documents.search",
        "documents.search",
        "documents.search",
        "documents.search",
        "documents.search",
        "documents.search",
        "documents.search",
        "documents.search",
        "documents.search",
        "documents.search",
        "documents.search",
      ]);
      for (const call of ledger.pinecone_calls) {
        expect(call.api_version).toBe("2026-10");
        expect(call.gateway).toBe("http://sprite.internal/v1/gateway/pinecone/<connection_id>");
        expect(call.http_status).toBeGreaterThanOrEqual(200);
        expect(call.http_status).toBeLessThan(300);
        expect(call.evidence_file).toMatch(/^evidence\/2026-12-26T14-59-00Z-pc-\d{3}-[a-z-]+\.json$/);
        expect(existsSync(join(root, call.evidence_file))).toBe(true);
      }
      expect(ledger.self_verification.headline).toBe("SELF-GRADE 8/8 PASS");
      expect(ledger.checkpoints).toEqual([]);

      // calls.jsonl equals the ledger's pinecone_calls array
      const jsonl = readFileSync(join(paths.evidenceDir, "calls.jsonl"), "utf8").trim().split("\n");
      expect(jsonl).toHaveLength(17);
      expect(JSON.parse(jsonl[0] ?? "{}")).toMatchObject({ call_id: "pc-001", step: "indexes.list" });

      // evidence digests are served next to the rendered page
      expect(existsSync(join(paths.publicEvidenceDir, "2026-12-26T14-59-00Z-pc-001-indexes-list.json"))).toBe(true);

      // otel jsonl: every line is a JSON record with trace/span ids and attributes
      const otel = readFileSync(paths.otelFile, "utf8").trim().split("\n");
      expect(otel.length).toBeGreaterThan(10);
      for (const line of otel) {
        const record = JSON.parse(line) as Record<string, unknown>;
        expect(typeof record.timestamp).toBe("string");
        expect(typeof record.severity_text).toBe("string");
        expect(typeof record.body).toBe("string");
        expect(typeof record.trace_id).toBe("string");
        expect(typeof record.span_id).toBe("string");
        expect(typeof record.attributes).toBe("object");
      }
      const events = otel.map((line) => (JSON.parse(line) as { body: string }).body);
      expect(events).toContain("pinecone.documents.search");
      expect(events).toContain("krampus.audit.complete");

      // rendered HTML equals what renderControlRoom produces from the saved ledger
      expect(readFileSync(join(paths.publicDir, "index.html"), "utf8")).toBe(renderControlRoom(ledger));
    } finally {
      removeRoot(root);
    }
  });

  test("a second audit with the same input keeps the same ledger_version and receipt hash", async () => {
    const root = tempRoot();
    try {
      const first = await auditMock(root);
      const second = await auditMock(root, { startSequence: first.result.ledger.pinecone_calls.length });

      expect(second.result.versionChanged).toBe(false);
      expect(second.result.previousVersion).toBe(1);
      expect(second.result.ledger.ledger_version).toBe(1);
      expect(second.result.ledger.receipt.hash).toBe(first.result.ledger.receipt.hash);

      // a pre-run checkpoint was taken before the second run and points at the first state
      const preRun = second.result.ledger.checkpoints.find((entry) => entry.kind === "pre-run");
      expect(preRun).toBeDefined();
      expect(preRun?.ledger_version_before).toBe(1);
      expect(preRun?.ledger_version_after).toBe(1);
      // repeat.matches[].call_id points at this run's call ids, so the state sha moves even when the
      // receipt (version + hash) is unchanged — the receipt hash is the reproducibility contract (SV3).
      expect(preRun?.ledger_sha256_before).toMatch(/^[0-9a-f]{64}$/);
      expect(preRun?.ledger_sha256_after).toMatch(/^[0-9a-f]{64}$/);
      expect(preRun?.restorable_by).toBe(`krampus undo forgive ${preRun?.checkpoint_id}`);
      expect(second.result.ledger.pinecone_calls).toHaveLength(33); // 17 carried + 16 new (index exists)
      expect(second.result.ledger.pinecone_calls[17]?.call_id).toBe("pc-018");
      expect(second.result.ledger.self_verification.headline).toBe("SELF-GRADE 8/8 PASS");
    } finally {
      removeRoot(root);
    }
  });

  test("documents API blocked → vector fallback still produces the repeat offender, flagged in the HTML", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root, { documentsApiForbidden: true });
      const ledger = result.ledger;

      // documents/* calls fail with 403/404, then vectors.upsert + vectors.query take over
      expect(ledger.pinecone_calls.some((call) => call.http_status === 403 || call.http_status === 404)).toBe(true);
      expect(ledger.pinecone_calls.some((call) => call.step === "vectors.upsert")).toBe(true);
      expect(ledger.pinecone_calls.some((call) => call.step === "vectors.query")).toBe(true);

      // the repeat offender is still found, via vectors
      const pr42 = ledger.items.find((item) => item.id === "n:mg-mg-mg/krampus:pr:42");
      expect(pr42?.repeat.count).toBe(3);
      expect(
        pr42?.repeat.matches.every(
          (match) => match.anchor === "same_repo_keyword" || match.anchor === "same_repo_score",
        ),
      ).toBe(true);

      expect(result.html).toContain("transport: vector-fallback");
      // failed documents calls are kept in the table (FAILED) and SV6 must fail honestly
      expect(result.html).toContain("FAILED");
      const sv = ledger.self_verification;
      const sv6 = sv.checks.find((check) => check.id === "SV6");
      expect(sv6?.passed).toBe(false);
      expect(sv.headline).toContain("FAIL");
    } finally {
      removeRoot(root);
    }
  });

  test("a failing step marks ok:false in the run log and the CLI surfaces it", async () => {
    const root = tempRoot();
    try {
      const bundle = mockBundle(root);
      const failing = {
        ...bundle.runtime,
        loadSnapshot: async () => {
          throw new Error("github connector 503");
        },
      };
      const message = await rejectionMessage(() =>
        runAudit(failing, { root, trigger: "manual", explain: false, verify: false }),
      );
      expect(message).toContain("github connector 503");
      expect(readLedgerFile(krampusPaths(root))).toBeNull();
    } finally {
      removeRoot(root);
    }
  });

  test("fixed clock yields the documented ages and KST issued stamp", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const n1 = result.ledger.items.find((item) => item.rule_id === "N1");
      expect(n1?.evidence.age_days).toBe(54);
      expect(result.ledger.receipt.issued_at).toBe(FIXED_NOW.toISOString());
      expect(result.html).toContain("ISSUED 2026-12-26 23:59 KST");
    } finally {
      removeRoot(root);
    }
  });
});
