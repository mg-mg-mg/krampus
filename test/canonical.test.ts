import { describe, expect, test } from "bun:test";
import { canonicalJson, documentId, ledgerContentSha256, receiptHashOf, sha256Hex } from "../src/canonical.ts";
import { emptyLedger } from "../src/audit.ts";
import { FIXED_NOW, removeRoot, tempRoot, auditMock } from "./helpers.ts";

describe("canonicalJson", () => {
  test("sorts object keys ascending and emits no whitespace", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } })).toBe(
      '{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}',
    );
  });

  test("keeps array order and UTF-8 characters", () => {
    expect(canonicalJson(["b", "a", "탄광"])).toBe('["b","a","탄광"]');
  });
});

describe("receipt hash", () => {
  test("is deterministic for the same input", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const { ledger } = result;
      const again = receiptHashOf(ledger.ledger_version, ledger.items, ledger.excluded);
      expect(again).toBe(ledger.receipt.hash);
      expect(again.startsWith("sha256:")).toBe(true);
      expect(again.length).toBe("sha256:".length + 64);
    } finally {
      removeRoot(root);
    }
  });

  test("changes when ledger_version changes (version is in the payload)", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const { ledger } = result;
      const bumped = receiptHashOf(ledger.ledger_version + 1, ledger.items, ledger.excluded);
      expect(bumped).not.toBe(ledger.receipt.hash);
    } finally {
      removeRoot(root);
    }
  });

  test("changes when an exclusion changes", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const { ledger } = result;
      const withoutOne = ledger.excluded.slice(1);
      expect(receiptHashOf(ledger.ledger_version, ledger.items, withoutOne)).not.toBe(ledger.receipt.hash);
    } finally {
      removeRoot(root);
    }
  });
});

describe("documentId", () => {
  test("is the first 16 hex characters of sha256(evidence_url)", () => {
    const url = "https://github.com/mg-mg-mg/krampus/pull/42";
    const id = documentId(url);
    expect(id).toBe(sha256Hex(url).slice(0, 16));
    expect(id).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("ledger content hash", () => {
  test("ignores append-only trails (checkpoints, forgiveness_log, pinecone_calls)", () => {
    const ledger = emptyLedger(FIXED_NOW);
    const before = ledgerContentSha256(ledger);
    const withTrails = {
      ...ledger,
      checkpoints: [
        {
          checkpoint_id: "cp-20261226-145900",
          at: FIXED_NOW.toISOString(),
          kind: "pre-run" as const,
          ledger_version_before: 1,
          ledger_sha256_before: "a",
          ledger_version_after: 2,
          ledger_sha256_after: "b",
          restorable_by: "krampus undo forgive cp-20261226-145900",
        },
      ],
      pinecone_calls: [],
    };
    expect(ledgerContentSha256(withTrails)).toBe(before);
    expect(ledgerContentSha256({ ...ledger, ledger_version: 2 })).not.toBe(before);
  });
});
