// Mock runtime (MOCK=1): fixtures/mock-github.json + an in-process Pinecone stand-in.
// The Control Room renders a MOCK RUN banner (run.sprite = "mock-local") for these runs.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { GitHubSnapshot } from "./types.ts";
import type { AuditRuntime } from "./audit.ts";
import type { ForgiveRuntime } from "./forgive.ts";
import { OtelLogger } from "./logger.ts";
import { CallRecorder } from "./recorder.ts";
import { PineconeApi } from "./pinecone-api.ts";
import { MockPineconeTransport, hashEmbed } from "./mock-pinecone.ts";
import { krampusPaths } from "./store.ts";

export const MOCK_GATEWAY_LABEL = "http://sprite.internal/v1/gateway/pinecone/<connection_id>";
export const INDEX_NAME = "krampus";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_FIXTURE_PATH = resolve(HERE, "..", "fixtures", "mock-github.json");

export interface MockRuntimeOptions {
  root: string;
  now: () => Date;
  startSequence?: number;
  documentsApiForbidden?: boolean;
  fixturePath?: string;
}

export interface MockRuntimeBundle {
  runtime: AuditRuntime;
  forgiveRuntime: ForgiveRuntime;
  snapshot: GitHubSnapshot;
}

export function loadSnapshotFixture(fixturePath: string = DEFAULT_FIXTURE_PATH): GitHubSnapshot {
  return JSON.parse(readFileSync(fixturePath, "utf8")) as GitHubSnapshot;
}

export function buildMockRuntime(options: MockRuntimeOptions): MockRuntimeBundle {
  const now = options.now;
  const paths = krampusPaths(options.root);
  const snapshot = loadSnapshotFixture(options.fixturePath);
  const logger = new OtelLogger({
    logPath: paths.otelFile,
    clock: now,
    baseAttributes: { "service.mode": "mock", "krampus.sprite": "mock-local" },
  });
  const recorder = new CallRecorder({
    evidenceDir: paths.evidenceDir,
    clock: now,
    gatewayLabel: MOCK_GATEWAY_LABEL,
    startSequence: options.startSequence ?? 0,
  });
  const transport = new MockPineconeTransport({
    storePath: paths.mockStoreFile,
    ...(options.documentsApiForbidden === true ? { documentsApiForbidden: true } : {}),
  });
  const pinecone = new PineconeApi({
    transport,
    recorder,
    logger,
    indexName: INDEX_NAME,
    embed: (text) => hashEmbed(text),
    fallbackDimension: 64,
  });
  const runtime: AuditRuntime = {
    mode: "mock",
    adapterStatus: () => {
      const calls = recorder.calls;
      const failures = calls.filter((call) => call.http_status < 200 || call.http_status >= 300);
      const last = failures.at(-1);
      return [
        {
          provider: "github",
          state: "ok",
          transport: "mock-fixture",
          requests: 0,
          retries: 0,
          failures: 0,
          last_status: null,
          last_error: null,
          rate_limit_remaining: null,
          note: "local fixture — no network call",
        },
        {
          provider: "pinecone",
          state: !last ? "ok" : failures.length === calls.length ? "failed" : "degraded",
          transport: "mock-gateway",
          requests: calls.length,
          retries: 0,
          failures: failures.length,
          last_status: calls.at(-1)?.http_status ?? null,
          last_error: last ? `${last.failure_kind}: HTTP ${last.http_status}` : null,
          rate_limit_remaining: null,
          note: `${calls.length} mock gateway call${calls.length === 1 ? "" : "s"} — no network call`,
        },
      ];
    },
    sprite: "mock-local",
    now,
    loadSnapshot: async () => JSON.parse(JSON.stringify(snapshot)) as GitHubSnapshot,
    checkLink: async (url: string) => snapshot.link_status?.[url] ?? 200,
    pinecone,
    recorder,
    logger,
  };
  const forgiveRuntime: ForgiveRuntime = { ...runtime, root: options.root };
  return { runtime, forgiveRuntime, snapshot };
}
