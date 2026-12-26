// Pinecone gateway call recorder: one PineconeCall per gateway request + evidence files.
// SSOT: docs/control-room-spec.md §3-3 (PineconeCall) and §6 (Pinecone Evidence Panel).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PineconeCall, PineconeStep } from "./types.ts";

export const PINECONE_API_VERSION = "2026-10";

const SECRET_PATTERNS: RegExp[] = [
  /(api-key["'\s:=]+)[^\s",}]+/gi,
  /(authorization["'\s:=]+)[^\s",}]+/gi,
  /(pc_[a-z0-9]{8,})/gi,
  /(PINECONE_API_KEY["'\s:=]+)[^\s",}]+/gi,
];

/** Removes credential-shaped substrings from text that may be stored or published. */
export function redactSecrets(text: string): string {
  let output = text;
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, (_match, prefix: string | undefined) => `${prefix ?? ""}[redacted]`);
  }
  return output;
}

/** The gateway URL with the connection id masked: .../gateway/pinecone/<connection_id> */
export function redactGateway(gatewayUrl: string): string {
  const trimmed = gatewayUrl.replace(/\/+$/, "");
  const marker = "/v1/gateway/";
  const at = trimmed.indexOf(marker);
  if (at === -1) return trimmed;
  const rest = trimmed.slice(at + marker.length).split("/");
  const provider = rest[0] ?? "pinecone";
  return `${trimmed.slice(0, at)}${marker}${provider}/<connection_id>`;
}

export function evidenceFileName(at: string, callId: string, step: PineconeStep): string {
  const stamp = at.replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-");
  return `evidence/${stamp}-${callId}-${step.replace(/\./g, "-")}.json`;
}

export function shortUtcStamp(iso: string): string {
  return iso.replace(/\.\d{3}Z$/, "Z");
}

export interface CallRecordInput extends Pick<PineconeCall, "attempts" | "retries" | "failure_kind"> {
  step: PineconeStep;
  method: "GET" | "POST";
  path: string;
  requestDigest: PineconeCall["request_digest"];
  httpStatus: number;
  latencyMs: number;
  responseDigest: PineconeCall["response_digest"];
  rawText: string;
}

export interface CallRecorderOptions {
  /** Directory that holds evidence/ files (usually <root>/evidence). */
  evidenceDir: string;
  clock: () => Date;
  /** Masked gateway label, e.g. http://sprite.internal/v1/gateway/pinecone/<connection_id> */
  gatewayLabel: string;
  apiVersion?: string;
  startSequence?: number;
  writeRaw?: boolean;
}

export class CallRecorder {
  readonly calls: PineconeCall[] = [];
  private seq: number;
  private readonly evidenceDir: string;
  private readonly clock: () => Date;
  private readonly gatewayLabel: string;
  private readonly apiVersion: string;
  private readonly writeRaw: boolean;

  constructor(options: CallRecorderOptions) {
    this.evidenceDir = options.evidenceDir;
    this.clock = options.clock;
    this.gatewayLabel = options.gatewayLabel;
    this.apiVersion = options.apiVersion ?? PINECONE_API_VERSION;
    this.seq = options.startSequence ?? 0;
    this.writeRaw = options.writeRaw ?? true;
  }

  record(input: CallRecordInput): PineconeCall {
    this.seq += 1;
    const callId = `pc-${String(this.seq).padStart(3, "0")}`;
    const at = shortUtcStamp(this.clock().toISOString());
    const evidenceFile = evidenceFileName(at, callId, input.step);
    const call: PineconeCall = {
      call_id: callId,
      at,
      step: input.step,
      method: input.method,
      path: input.path,
      gateway: this.gatewayLabel,
      api_version: this.apiVersion,
      request_digest: input.requestDigest,
      http_status: input.httpStatus,
      latency_ms: input.latencyMs,
      response_digest: input.responseDigest,
      evidence_file: evidenceFile,
    };
    if (input.attempts !== undefined) call.attempts = input.attempts;
    if (input.retries !== undefined) call.retries = input.retries;
    if (input.failure_kind !== undefined) call.failure_kind = input.failure_kind;
    this.calls.push(call);

    mkdirSync(this.evidenceDir, { recursive: true });
    const digestPath = join(this.evidenceDir, evidenceFile.replace(/^evidence\//, ""));
    const digest = {
      ...call,
      redacted: true,
      response_preview: redactSecrets(input.rawText).slice(0, 4000),
    };
    writeFileSync(digestPath, `${JSON.stringify(digest, null, 2)}\n`, "utf8");

    if (this.writeRaw) {
      const rawDir = join(this.evidenceDir, "raw");
      mkdirSync(rawDir, { recursive: true });
      writeFileSync(join(rawDir, `${callId}.json`), redactSecrets(input.rawText), "utf8");
    }
    return call;
  }

  appendCallsJsonl(filePath: string): void {
    mkdirSync(join(filePath, ".."), { recursive: true });
    const lines = this.calls.map((call) => JSON.stringify(call)).join("\n");
    writeFileSync(filePath, lines.length > 0 ? `${lines}\n` : "", "utf8");
  }
}
