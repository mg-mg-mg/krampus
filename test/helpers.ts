import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildMockRuntime, type MockRuntimeBundle } from "../src/mock-runtime.ts";
import { runAudit, type AuditResult } from "../src/audit.ts";

/** 23:59 KST on 2026-12-26 — the nightly run instant the fixtures are dated for. */
export const FIXED_NOW = new Date("2026-12-26T14:59:00Z");

export function tempRoot(prefix = "krampus-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removeRoot(root: string): void {
  rmSync(root, { recursive: true, force: true });
}

export interface MockOptions {
  now?: Date;
  startSequence?: number;
  documentsApiForbidden?: boolean;
}

export function mockBundle(root: string, options: MockOptions = {}): MockRuntimeBundle {
  const clock = options.now ?? FIXED_NOW;
  return buildMockRuntime({
    root,
    now: () => clock,
    startSequence: options.startSequence ?? 0,
    ...(options.documentsApiForbidden === true ? { documentsApiForbidden: true } : {}),
  });
}

/** Runs fn and returns the error message ("" when it resolved). */
export async function rejectionMessage(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export async function auditMock(
  root: string,
  options: MockOptions = {},
): Promise<{ result: AuditResult; bundle: MockRuntimeBundle }> {
  const bundle = mockBundle(root, options);
  const result = await runAudit(bundle.runtime, { root, trigger: "manual", explain: false, verify: false });
  return { result, bundle };
}
