// Data directory layout (Sprite: /home/sprite/krampus — local: --root or KRAMPUS_ROOT).
//   ledger.json                      — the ledger (krampus.ledger.v3) SSOT
//   checkpoints/cp-<UTC>.json        — snapshot taken before a run / a forgive
//   checkpoints/cp-<UTC>.meta.json   — snapshot metadata (kind, sha256)
//   evidence/…                       — per-call digest files + raw/
//   public/index.html                — rendered Control Room
//   public/evidence/…                — digests served next to the page
//   logs/otel.jsonl                  — OpenTelemetry-shaped log lines

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Ledger } from "./types.ts";
import { parseLedger } from "./schema.ts";
import { ledgerContentSha256 } from "./canonical.ts";

export interface KrampusPaths {
  root: string;
  ledgerFile: string;
  checkpointsDir: string;
  evidenceDir: string;
  publicDir: string;
  publicEvidenceDir: string;
  logsDir: string;
  otelFile: string;
  mockStoreFile: string;
}

export function krampusPaths(root: string): KrampusPaths {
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

export function ensureKrampusDirs(paths: KrampusPaths): void {
  for (const dir of [
    paths.root,
    paths.checkpointsDir,
    paths.evidenceDir,
    join(paths.evidenceDir, "raw"),
    paths.publicDir,
    paths.publicEvidenceDir,
    paths.logsDir,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
}

export function formatLedgerJson(ledger: Ledger): string {
  return `${JSON.stringify(ledger, null, 2)}\n`;
}

export function readLedgerFile(paths: KrampusPaths): Ledger | null {
  if (!existsSync(paths.ledgerFile)) return null;
  const parsed: unknown = JSON.parse(readFileSync(paths.ledgerFile, "utf8"));
  return parseLedger(parsed);
}

export function writeLedgerFile(paths: KrampusPaths, ledger: Ledger): void {
  mkdirSync(paths.root, { recursive: true });
  writeFileSync(paths.ledgerFile, formatLedgerJson(ledger), "utf8");
}

export function writeHtmlFile(paths: KrampusPaths, html: string): string {
  mkdirSync(paths.publicDir, { recursive: true });
  const target = join(paths.publicDir, "index.html");
  writeFileSync(target, html, "utf8");
  return target;
}

/** cp-YYYYMMDD-HHMMSS in UTC. */
export function checkpointId(at: Date): string {
  const iso = at.toISOString();
  const stamp = `${iso.slice(0, 10).replace(/-/g, "")}-${iso.slice(11, 19).replace(/:/g, "")}`;
  return `cp-${stamp}`;
}

export interface CheckpointMeta {
  checkpoint_id: string;
  at: string;
  kind: string;
  ledger_sha256: string;
  ledger_version: number;
}

export function checkpointSnapshotPath(paths: KrampusPaths, id: string): string {
  return join(paths.checkpointsDir, `${id}.json`);
}

export function checkpointMetaPath(paths: KrampusPaths, id: string): string {
  return join(paths.checkpointsDir, `${id}.meta.json`);
}

/** cp-YYYYMMDD-HHMMSS, suffixed -2, -3 when a checkpoint already exists for that second. */
export function uniqueCheckpointId(paths: KrampusPaths, at: Date): string {
  const base = checkpointId(at);
  if (!existsSync(checkpointSnapshotPath(paths, base))) return base;
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!existsSync(checkpointSnapshotPath(paths, candidate))) return candidate;
  }
  return `${base}-${at.getTime()}`;
}

/** Writes an exact snapshot of the ledger (before a change) plus its meta sidecar. */
export function writeCheckpointSnapshot(
  paths: KrampusPaths,
  id: string,
  ledger: Ledger,
  kind: "pre-run" | "pre-forgive",
  at: Date,
): CheckpointMeta {
  mkdirSync(paths.checkpointsDir, { recursive: true });
  writeFileSync(checkpointSnapshotPath(paths, id), formatLedgerJson(ledger), "utf8");
  const meta: CheckpointMeta = {
    checkpoint_id: id,
    at: at.toISOString(),
    kind,
    ledger_sha256: ledgerContentSha256(ledger),
    ledger_version: ledger.ledger_version,
  };
  writeFileSync(checkpointMetaPath(paths, id), `${JSON.stringify(meta, null, 2)}\n`, "utf8");
  return meta;
}

export interface RestoredCheckpoint {
  ledger: Ledger;
  meta: CheckpointMeta;
  shaMatches: boolean;
}

export function readCheckpointSnapshot(paths: KrampusPaths, id: string): RestoredCheckpoint | null {
  const snapshotPath = checkpointSnapshotPath(paths, id);
  const metaPath = checkpointMetaPath(paths, id);
  if (!existsSync(snapshotPath) || !existsSync(metaPath)) return null;
  const parsed: unknown = JSON.parse(readFileSync(snapshotPath, "utf8"));
  const ledger = parseLedger(parsed);
  const meta = JSON.parse(readFileSync(metaPath, "utf8")) as CheckpointMeta;
  const shaMatches = ledgerContentSha256(ledger) === meta.ledger_sha256;
  return { ledger, meta, shaMatches };
}

/** Copies evidence digest files next to the rendered page so `raw digest` links resolve. */
export function copyEvidenceToPublic(paths: KrampusPaths): void {
  if (!existsSync(paths.evidenceDir)) return;
  mkdirSync(paths.publicEvidenceDir, { recursive: true });
  for (const name of readdirSync(paths.evidenceDir)) {
    if (!name.endsWith(".json")) continue;
    copyFileSync(join(paths.evidenceDir, name), join(paths.publicEvidenceDir, name));
  }
}
