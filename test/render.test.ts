import { afterEach, beforeEach, expect, test } from "bun:test";
import { forgiveItem, undoForgive } from "../src/forgive.ts";
import { renderControlRoom } from "../src/render.ts";
import type { Ledger } from "../src/types.ts";
import { auditMock, FIXED_NOW, mockBundle, removeRoot, tempRoot } from "./helpers.ts";

let root: string;
let ledger: Ledger;
beforeEach(async () => {
  root = tempRoot();
  ledger = (await auditMock(root)).result.ledger;
});
afterEach(() => removeRoot(root));

test("mock adapter labels, receipt proof and reversible flow", () => {
  const html = renderControlRoom(ledger);
  expect(html).toContain('class="adstrip"');
  expect(html).toContain("MOCK FIXTURE");
  expect(html).toContain("MOCK GATEWAY");
  expect(html).toContain('class="adchip ok mock"');
  expect(html).toMatch(
    /class="stampwrap">\s*<div class="stamp"[^>]*>REPEAT OFFENDER ×3<\/div>\s*<div class="kv">mg-mg-mg\/krampus — since 2024/,
  );
  expect(html).toContain("Pinecone hybrid search · y2024 + y2025 · call pc-013, pc-014");
  expect(html).toContain("@media (max-width:760px)");
  expect(html).toContain(".stampwrap{align-items:flex-start}");
  expect(html).toContain('class="flow"');
  for (const label of ["1 · FORGIVE", "2 · CHECKPOINT", "3 · UNDO", "No forgiveness yet"])
    expect(html).toContain(label);
  delete ledger.run.adapters;
  expect(renderControlRoom(ledger)).not.toContain('class="adstrip"');
});

test("live states show the remaining limit and keep the last error in the tooltip", () => {
  const [github, pinecone] = ledger.run.adapters ?? [];
  if (!github || !pinecone) throw Error("missing adapters");
  Object.assign(github, {
    transport: "oauth-connector",
    state: "degraded",
    rate_limit_remaining: 4998,
    note: "2 requests · 1 retry",
  });
  Object.assign(pinecone, { transport: "documents", state: "failed", last_error: 'HTTP 503 "unavailable"' });
  const html = renderControlRoom(ledger);
  expect(html).toContain('class="adchip degraded"');
  expect(html).toContain('class="adchip failed"');
  expect(html).toContain("2 requests · 1 retry · rate limit 4,998");
  expect(html).toMatch(/title="[^"]* · last: HTTP 503 &quot;unavailable&quot;"/);
  expect(html.replace(/title="[^"]*"/g, "")).not.toContain("unavailable");
});

test("forgive, undo, forgive renders the saved timeline in time order", async () => {
  const id = "n:mg-mg-mg/krampus:pr:42";
  const runtime = (previous: Ledger, ms: number) =>
    mockBundle(root, { startSequence: previous.pinecone_calls.length, now: new Date(FIXED_NOW.getTime() + ms) })
      .forgiveRuntime;
  const first = await forgiveItem(runtime(ledger, 1), id);
  const undone = await undoForgive(runtime(first.ledger, 2), first.checkpointId);
  const second = await forgiveItem(runtime(undone.ledger, 3), id);
  const html = renderControlRoom(second.ledger);
  expect(await Bun.file(second.htmlPath).text()).toBe(html);
  expect(second.ledger.run.adapters).toHaveLength(2);
  expect(html).toContain("FORGIVEN 1 (REVERSIBLE)");
  expect(html).toContain("CURRENT STATE: 1 forgiven · ledger v2");
  expect(html).toContain("krampus undo forgive cp-");
  const undoRow = html.match(/class="fgrow undone"[^]*?<\/div>/)?.[0];
  expect(undoRow).toContain("UNDONE</b> · restored v2 → v1");
  expect(undoRow).toContain("ledger sha256");
  const hash = first.entry.before_hash.replace(/^sha256:/, "");
  expect(undoRow).toContain(`receipt hash back to ${hash.slice(0, 12)}…${hash.slice(-4)} (identical to pre-forgive)`);
  const rows = (page: string) => Array.from(page.matchAll(/class="fgrow[^"]*" (data-[^>]+)>/g), (m) => m[1]);
  const restore = `data-checkpoint="${first.checkpointId}"`;
  expect(rows(html)).toEqual(['data-forgive="fg-001"', restore, 'data-forgive="fg-002"']);
  const restoreEvent = second.ledger.checkpoints.find((c) => c.kind === "undo-forgive");
  if (!restoreEvent) throw Error("missing restore");
  restoreEvent.at = first.entry.at;
  expect(rows(renderControlRoom(second.ledger))[0]).toBe(restore);
});

test("page stays self-contained and within the size and secret limits", () => {
  const html = renderControlRoom(ledger);
  expect(html).not.toMatch(/<(script|link|img|iframe)\b|@import|url\(\s*["']?https?:/i);
  for (const match of html.matchAll(/href="([^"]*)"/g))
    expect(match[1]).toMatch(/^(https:\/\/github\.com\/|evidence\/)/);
  expect(Buffer.byteLength(html)).toBeLessThanOrEqual(150 * 1024);
  expect(html).not.toMatch(/api-key|authorization|PINECONE_API_KEY|conn_/i);
});
