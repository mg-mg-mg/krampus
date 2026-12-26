import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { computeSelfVerification } from "../src/self-grade.ts";
import { renderControlRoom } from "../src/render.ts";
import { receiptHashOf } from "../src/canonical.ts";
import { FIXED_NOW, auditMock, removeRoot, tempRoot } from "./helpers.ts";

describe("self-grade SV1–SV8", () => {
  test("a clean mock audit grades 8/8 PASS with measured details", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const sv = result.ledger.self_verification;
      expect(sv.total).toBe(8);
      expect(sv.passed).toBe(8);
      expect(sv.headline).toBe("SELF-GRADE 8/8 PASS");
      const byId = new Map(sv.checks.map((check) => [check.id, check]));
      expect(byId.get("SV1")?.detail).toBe("Evidence links: 8/8 reachable (100%)");
      expect(byId.get("SV2")?.detail).toBe("Rule re-check: 0 false positives / 4");
      expect(byId.get("SV3")?.passed).toBe(true);
      expect(byId.get("SV4")?.detail).toBe("Exclusions: 18/18 with a reason");
      expect(byId.get("SV5")?.detail).toContain("2/2 badge items backed");
      expect(byId.get("SV6")?.detail).toBe("Pinecone gateway: 17/17 calls captured (HTTP 2xx)");
      expect(byId.get("SV7")?.detail).toBe("Secrets in output: 0");
      expect(byId.get("SV8")?.passed).toBe(true);
      for (const check of sv.checks) {
        expect(check.method.length).toBeGreaterThan(0);
        expect(check.threshold.length).toBeGreaterThan(0);
      }
    } finally {
      removeRoot(root);
    }
  });

  test("SV3 fails when receipt.hash is tampered with", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const ledger = structuredClone(result.ledger);
      ledger.receipt.hash = `sha256:${"0".repeat(64)}`;
      const sv = computeSelfVerification({
        ledger,
        html: result.html,
        evidenceDir: join(root, "evidence"),
        now: FIXED_NOW,
      });
      const sv3 = sv.checks.find((check) => check.id === "SV3");
      expect(sv3?.passed).toBe(false);
      expect(sv.headline).toBe("SELF-GRADE 7/8 — FAIL");
    } finally {
      removeRoot(root);
    }
  });

  test("SV8 fails when copy invents a number that is not in the ledger facts", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const ledger = structuredClone(result.ledger);
      const n1 = ledger.items.find((item) => item.rule_id === "N1");
      expect(n1).toBeDefined();
      if (n1 === undefined) return;
      n1.verdict_reason = "Open PR #42 has waited 99 days for review (Rule N1).";
      const sv = computeSelfVerification({
        ledger,
        html: result.html,
        evidenceDir: join(root, "evidence"),
        now: FIXED_NOW,
      });
      const sv8 = sv.checks.find((check) => check.id === "SV8");
      expect(sv8?.passed).toBe(false);
      expect(sv8?.detail).toContain("99");
    } finally {
      removeRoot(root);
    }
  });

  test("SV5 fails with an explicit detail when there is no repeat offender to back", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const ledger = structuredClone(result.ledger);
      for (const item of ledger.items) {
        item.repeat = { count: 1, years: [2026], badge: false, matches: [], considered: item.repeat.considered };
      }
      ledger.receipt.repeat_badge = null;
      ledger.receipt.hash = receiptHashOf(ledger.ledger_version, ledger.items, ledger.excluded);
      const sv = computeSelfVerification({
        ledger,
        html: result.html,
        evidenceDir: join(root, "evidence"),
        now: FIXED_NOW,
      });
      const sv5 = sv.checks.find((check) => check.id === "SV5");
      expect(sv5?.passed).toBe(false);
      expect(sv5?.detail).toBe("no repeat offender to back (searched 3 of 3 past namespaces)");
    } finally {
      removeRoot(root);
    }
  });

  test("SV7 fails when a credential-shaped string appears in the HTML", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const html = `${result.html}\n<!-- Authorization: Bearer abc -->`;
      const sv = computeSelfVerification({
        ledger: result.ledger,
        html,
        evidenceDir: join(root, "evidence"),
        now: FIXED_NOW,
      });
      const sv7 = sv.checks.find((check) => check.id === "SV7");
      expect(sv7?.passed).toBe(false);
      expect(sv7?.detail).toBe("Secrets in output: 1");
    } finally {
      removeRoot(root);
    }
  });

  test("SV6 fails when an evidence file is missing on disk", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const firstCall = result.ledger.pinecone_calls[0];
      expect(firstCall).toBeDefined();
      if (firstCall === undefined) return;
      rmSync(join(root, "evidence", firstCall.evidence_file.replace(/^evidence\//, "")));
      const sv = computeSelfVerification({
        ledger: result.ledger,
        html: result.html,
        evidenceDir: join(root, "evidence"),
        now: FIXED_NOW,
      });
      const sv6 = sv.checks.find((check) => check.id === "SV6");
      expect(sv6?.passed).toBe(false);
      expect(sv6?.detail).toBe("Pinecone gateway: 16/17 calls captured (HTTP 2xx)");
    } finally {
      removeRoot(root);
    }
  });

  test("SV4 fails when an exclusion loses its reason", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const ledger = structuredClone(result.ledger);
      const first = ledger.excluded[0];
      expect(first).toBeDefined();
      if (first === undefined) return;
      first.reason = "";
      const sv = computeSelfVerification({
        ledger,
        html: result.html,
        evidenceDir: join(root, "evidence"),
        now: FIXED_NOW,
      });
      const sv4 = sv.checks.find((check) => check.id === "SV4");
      expect(sv4?.passed).toBe(false);
      expect(sv4?.detail).toBe("Exclusions: 17/18 with a reason");
    } finally {
      removeRoot(root);
    }
  });
});

describe("Control Room render", () => {
  test("renders deterministically: same ledger -> identical bytes with 8 panels", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const first = renderControlRoom(result.ledger);
      const second = renderControlRoom(structuredClone(result.ledger));
      expect(first).toBe(second);
      expect(first).toBe(result.html);
      for (const id of ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]) {
        expect(first).toContain(`id="${id}"`);
      }
      expect(first).toContain("OFFICIAL COAL RECEIPT");
      expect(first).toContain("REPEAT OFFENDER ×3");
      expect(first).toContain("SELF-GRADE 8/8 PASS");
      expect(first).toContain("JUDGMENT LEDGER — every candidate, and why");
      expect(first).toContain("REPEAT OFFENDER DOCKET");
      expect(first).toContain("PINECONE EVIDENCE — every gateway call, captured");
      expect(first).toContain("NIGHT SHIFT — automation &amp; checkpoints");
      expect(first).toContain("FORGIVE LOG &amp; RESURRECTION PLAN");
      expect(first).toContain("REPRODUCE");
      expect(first).toContain("KRAMPUS CONTROL ROOM · NAUGHTY LIST DIVISION");
    } finally {
      removeRoot(root);
    }
  });

  test("is self-contained: no external script/link/font/image requests", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const html = result.html;
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/<link\b/i);
      expect(html).not.toMatch(/@import/i);
      expect(html).not.toMatch(/<img\b/i);
      expect(html).not.toMatch(/url\(\s*["']?https?:/i);
      expect(html).not.toMatch(/<iframe/i);
      // Every href is either a github permalink, the repo URL, or a relative evidence digest.
      for (const match of html.matchAll(/href="([^"]+)"/g)) {
        const href = match[1] ?? "";
        expect(href.startsWith("https://github.com/") || href.startsWith("evidence/"), `unexpected href ${href}`).toBe(
          true,
        );
      }
      expect(Buffer.byteLength(html, "utf8")).toBeLessThan(150 * 1024);
    } finally {
      removeRoot(root);
    }
  });

  test("a mock run carries the MOCK RUN banner; a live sprite name does not", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      expect(result.html).toContain("MOCK RUN — LOCAL FIXTURES · NOT A LIVE SPRITE RUN");
      const live = structuredClone(result.ledger);
      live.run.sprite = "krampus-1";
      expect(renderControlRoom(live)).not.toContain("MOCK RUN — LOCAL FIXTURES");
    } finally {
      removeRoot(root);
    }
  });

  test("escapes ledger strings (no raw HTML injection from a title)", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      const ledger = structuredClone(result.ledger);
      const n1 = ledger.items.find((item) => item.rule_id === "N1");
      if (n1 === undefined) return;
      n1.title = '<script>alert("x")</script>';
      const html = renderControlRoom(ledger);
      expect(html).not.toContain('<script>alert("x")</script>');
      expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    } finally {
      removeRoot(root);
    }
  });

  test("kst times render with a data-utc attribute for the raw UTC value", async () => {
    const root = tempRoot();
    try {
      const { result } = await auditMock(root);
      expect(result.html).toContain(`data-utc="${result.ledger.receipt.issued_at}"`);
      expect(result.html).toMatch(/ISSUED 2026-12-26 23:59 KST/);
      expect(result.html).toContain("ISSUED 2026-12-26 23:59 KST");
    } finally {
      removeRoot(root);
    }
  });
});
