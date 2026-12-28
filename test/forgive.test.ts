import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { forgiveItem, undoForgive } from "../src/forgive.ts";
import { readLedgerFile } from "../src/store.ts";
import { receiptHashOf } from "../src/canonical.ts";
import { parseLedger } from "../src/schema.ts";
import { auditMock, mockBundle, rejectionMessage, removeRoot, tempRoot } from "./helpers.ts";

const PR42 = "n:mg-mg-mg/krampus:pr:42";

describe("forgive + undo forgive (checkpoint restore model)", () => {
  test("forgive snapshots first, bumps version+hash, upserts the doc and logs fg-001", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const before = result.ledger;

      const bundle = mockBundle(root, { startSequence: before.pinecone_calls.length });
      const forgiven = await forgiveItem(bundle.forgiveRuntime, PR42);

      expect(forgiven.versionBefore).toBe(1);
      expect(forgiven.versionAfter).toBe(2);
      expect(forgiven.hashBefore).toBe(before.receipt.hash);
      expect(forgiven.hashAfter).not.toBe(before.receipt.hash);
      expect(forgiven.hashAfter).toBe(receiptHashOf(2, forgiven.ledger.items, forgiven.ledger.excluded));
      expect(forgiven.entry.id).toBe("fg-001");
      expect(forgiven.entry.item_id).toBe(PR42);
      expect(forgiven.entry.pinecone_call_id).toBe("pc-018");
      expect(forgiven.checkpointId).toMatch(/^cp-20261226-145900/);

      const ledger = forgiven.ledger;
      expect(ledger.ledger_version).toBe(2);
      const item = ledger.items.find((entry) => entry.id === PR42);
      expect(item?.status).toBe("forgiven");
      expect(item?.forgiven?.count).toBe(1);
      expect(item?.forgiven?.checkpoint_id).toBe(forgiven.checkpointId);

      // visible in the ledger as excluded X10
      const x10 = ledger.excluded.find((entry) => entry.rule_id === "X10");
      expect(x10?.code).toBe("already_forgiven");
      expect(x10?.reason).toContain("Forgiven on 2026-12-26");
      expect(x10?.id).toBe("x:mg-mg-mg/krampus:pr:42");

      // counts: 3 open naughty, 1 forgiven, badge stays ×3
      expect(ledger.receipt.counts.naughty).toBe(3);
      expect(ledger.receipt.counts.forgiven).toBe(1);
      expect(ledger.receipt.repeat_badge?.label).toBe("REPEAT OFFENDER ×3");

      // the gateway call is documents.upsert.forgive (200/202) and recorded in the ledger
      const call = ledger.pinecone_calls.find((entry) => entry.call_id === "pc-018");
      expect(call?.step).toBe("documents.upsert.forgive");
      expect(call?.path).toBe("/indexes/krampus/namespaces/y2026/documents/upsert");
      expect(call?.http_status).toBe(202);
      expect(call?.request_digest).toMatchObject({ namespace: "y2026", documents: 1 });

      // checkpoint snapshot file + meta exist
      const files = readdirSync(join(root, "checkpoints"));
      expect(files.some((name) => name.startsWith(forgiven.checkpointId) && name.endsWith(".meta.json"))).toBe(true);

      // self-grade recomputed on the forgiven ledger; the forgive run grades only its own call
      expect(forgiven.ledger.run.call_ids).toEqual(["pc-018"]);
      expect(ledger.self_verification.headline).toBe("SELF-GRADE 8/8 PASS");
      expect(ledger.self_verification.checks.find((check) => check.id === "SV6")?.detail).toBe(
        "Pinecone gateway: 1/1 calls captured (HTTP 2xx, this run)",
      );
      expect(parseLedger(JSON.parse(JSON.stringify(ledger))).ledger_version).toBe(2);
    } finally {
      removeRoot(root);
    }
  });

  test("undo forgive restores the snapshot: same version, identical hash, item open again", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const before = result.ledger;
      const bundle = mockBundle(root, { startSequence: before.pinecone_calls.length });
      const forgiven = await forgiveItem(bundle.forgiveRuntime, PR42);

      const undoBundle = mockBundle(root, { startSequence: forgiven.ledger.pinecone_calls.length });
      const undone = await undoForgive(undoBundle.forgiveRuntime, forgiven.checkpointId);

      expect(undone.identical).toBe(true);
      expect(undone.version).toBe(1);
      expect(undone.hash).toBe(before.receipt.hash);
      expect(undone.ledger.ledger_version).toBe(1);
      expect(undone.ledger.receipt.hash).toBe(before.receipt.hash);
      expect(undone.ledger.items.find((entry) => entry.id === PR42)?.status).toBe("open");
      expect(undone.ledger.excluded.some((entry) => entry.rule_id === "X10")).toBe(false);

      // append-only trails survive the restore
      expect(undone.ledger.forgiveness_log.map((entry) => entry.id)).toEqual(["fg-001"]);
      expect(undone.ledger.pinecone_calls.some((call) => call.call_id === "pc-018")).toBe(true);
      expect(undone.ledger.checkpoints.map((entry) => entry.kind)).toEqual(["pre-forgive", "undo-forgive"]);
      expect(undone.ledger.checkpoints[1]?.ledger_version_before).toBe(2);
      expect(undone.ledger.checkpoints[1]?.ledger_version_after).toBe(1);
      // the undo record gets its own id (-undo suffix) and a snapshot-info line, not a second restore command
      expect(undone.ledger.checkpoints[1]?.checkpoint_id).toBe(`${forgiven.checkpointId}-undo`);
      expect(undone.ledger.checkpoints[1]?.restorable_by).toContain("undo record");
      expect(undone.ledger.checkpoints[1]?.restorable_by).not.toContain("krampus undo forgive");
      // self-grade is refreshed after undo (not left on the forgiven ledger's snapshot)
      expect(undone.ledger.self_verification.headline).toBe("SELF-GRADE 8/8 PASS");
      expect(undone.ledger.self_verification.computed_at).toBe(undoBundle.forgiveRuntime.now().toISOString());

      // persisted on disk
      const fromDisk = readLedgerFile({ ...pathsOf(root) });
      expect(fromDisk?.ledger_version).toBe(1);
      expect(fromDisk?.receipt.hash).toBe(before.receipt.hash);
    } finally {
      removeRoot(root);
    }
  });

  test("forgive → undo → forgive again yields fg-002 and the same v2 hash", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const b1 = mockBundle(root, { startSequence: result.ledger.pinecone_calls.length });
      const first = await forgiveItem(b1.forgiveRuntime, PR42);
      const b2 = mockBundle(root, { startSequence: first.ledger.pinecone_calls.length });
      const undone = await undoForgive(b2.forgiveRuntime, first.checkpointId);
      const b3 = mockBundle(root, { startSequence: undone.ledger.pinecone_calls.length });
      const second = await forgiveItem(b3.forgiveRuntime, PR42);

      expect(second.entry.id).toBe("fg-002");
      expect(second.versionAfter).toBe(2);
      expect(second.hashAfter).toBe(first.hashAfter);
      expect(second.ledger.forgiveness_log.map((entry) => entry.id)).toEqual(["fg-001", "fg-002"]);
      expect(second.ledger.items.find((entry) => entry.id === PR42)?.status).toBe("forgiven");
    } finally {
      removeRoot(root);
    }
  });

  test("a re-audit after forgive carries the forgiveness (X10) and leaves version+hash unchanged", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const b1 = mockBundle(root, { startSequence: result.ledger.pinecone_calls.length });
      const forgiven = await forgiveItem(b1.forgiveRuntime, PR42);

      const second = await auditMock(root, { startSequence: forgiven.ledger.pinecone_calls.length });
      expect(second.result.versionChanged).toBe(false);
      expect(second.result.ledger.ledger_version).toBe(2);
      expect(second.result.ledger.receipt.hash).toBe(forgiven.hashAfter);
      expect(second.result.ledger.items.find((entry) => entry.id === PR42)?.status).toBe("forgiven");
      expect(second.result.ledger.excluded.some((entry) => entry.rule_id === "X10")).toBe(true);
      expect(second.result.ledger.forgiveness_log.map((entry) => entry.id)).toEqual(["fg-001"]);
      expect(second.result.ledger.checkpoints.some((entry) => entry.kind === "pre-run")).toBe(true);
      expect(second.result.ledger.self_verification.headline).toBe("SELF-GRADE 8/8 PASS");
    } finally {
      removeRoot(root);
    }
  });

  test("forgiving an unknown item or an already-forgiven item throws and leaves the ledger untouched", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const bundle = mockBundle(root, { startSequence: result.ledger.pinecone_calls.length });
      expect(await rejectionMessage(() => forgiveItem(bundle.forgiveRuntime, "n:nope:pr:1"))).toContain(
        "not in the ledger",
      );

      const b1 = mockBundle(root, { startSequence: result.ledger.pinecone_calls.length });
      await forgiveItem(b1.forgiveRuntime, PR42);
      const b2 = mockBundle(root, { startSequence: result.ledger.pinecone_calls.length + 1 });
      expect(await rejectionMessage(() => forgiveItem(b2.forgiveRuntime, PR42))).toContain("already forgiven");

      const ledger = readLedgerFile(pathsOf(root));
      expect(ledger?.ledger_version).toBe(2);
    } finally {
      removeRoot(root);
    }
  });

  test("undo of a missing checkpoint throws", async () => {
    const root = tempRoot();
    try {
      await auditMock(root);
      const bundle = mockBundle(root);
      expect(await rejectionMessage(() => undoForgive(bundle.forgiveRuntime, "cp-19990101-000000"))).toContain(
        "not found",
      );
    } finally {
      removeRoot(root);
    }
  });

  test("checkpoint snapshot lives in checkpoints/ and ledger.json is rewritten", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      expect(existsSync(result.ledgerPath)).toBe(true);
      const b1 = mockBundle(root, { startSequence: result.ledger.pinecone_calls.length });
      const forgiven = await forgiveItem(b1.forgiveRuntime, PR42);
      expect(existsSync(join(root, "checkpoints", `${forgiven.checkpointId}.json`))).toBe(true);
      const onDisk = JSON.parse(readFileSync(result.ledgerPath, "utf8")) as { ledger_version: number };
      expect(onDisk.ledger_version).toBe(2);
    } finally {
      removeRoot(root);
    }
  });
});

function pathsOf(root: string): Parameters<typeof readLedgerFile>[0] {
  // minimal KrampusPaths shape for readLedgerFile
  return {
    root,
    ledgerFile: join(root, "ledger.json"),
    checkpointsDir: join(root, "checkpoints"),
    evidenceDir: join(root, "evidence"),
    publicDir: join(root, "public"),
    publicEvidenceDir: join(root, "public", "evidence"),
    logsDir: join(root, "logs"),
    otelFile: join(root, "logs", "otel.jsonl"),
    mockStoreFile: join(root, "mock", "pinecone-store.json"),
  };
}
