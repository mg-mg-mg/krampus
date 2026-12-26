// OpenTelemetry-shaped JSONL logging: one JSON object per line, written to logs/otel.jsonl.
// No external collector is needed on the Sprite; the file is the span/log store.

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";

export type OtelValue = string | number | boolean | null;
export type OtelAttributes = Record<string, OtelValue>;

const SENSITIVE_KEY = /(api[_-]?key|authorization|password|secret|token)/i;
const SENSITIVE_VALUE =
  /(api[_-]?key["'\s:=]+[A-Za-z0-9_-]{8,}|authorization["'\s:=]+[A-Za-z0-9._-]{8,}|pc_[a-z0-9]{8,})/i;

function sanitize(attributes: OtelAttributes): OtelAttributes {
  const clean: OtelAttributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (SENSITIVE_KEY.test(key)) {
      clean[key] = "[redacted]";
      continue;
    }
    if (typeof value === "string" && SENSITIVE_VALUE.test(value)) {
      clean[key] = "[redacted]";
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

export interface OtelLoggerOptions {
  logPath: string;
  clock: () => Date;
  service?: string;
  traceId?: string;
  baseAttributes?: OtelAttributes;
}

export class OtelLogger {
  readonly traceId: string;
  private readonly logPath: string;
  private readonly clock: () => Date;
  private readonly service: string;
  private readonly baseAttributes: OtelAttributes;

  constructor(options: OtelLoggerOptions) {
    this.logPath = options.logPath;
    this.clock = options.clock;
    this.service = options.service ?? "krampus";
    this.traceId = options.traceId ?? randomBytes(16).toString("hex");
    this.baseAttributes = options.baseAttributes ?? {};
  }

  child(attributes: OtelAttributes): OtelLogger {
    return new OtelLogger({
      logPath: this.logPath,
      clock: this.clock,
      service: this.service,
      traceId: this.traceId,
      baseAttributes: { ...this.baseAttributes, ...attributes },
    });
  }

  info(body: string, attributes: OtelAttributes = {}): void {
    this.write("INFO", body, attributes);
  }

  warn(body: string, attributes: OtelAttributes = {}): void {
    this.write("WARN", body, attributes);
  }

  error(body: string, attributes: OtelAttributes = {}): void {
    this.write("ERROR", body, attributes);
  }

  async span<T>(name: string, attributes: OtelAttributes, fn: () => Promise<T> | T): Promise<T> {
    const spanId = randomBytes(8).toString("hex");
    const started = this.clock().getTime();
    this.write("INFO", `${name}.start`, { ...attributes, "krampus.span_id": spanId });
    try {
      const result = await fn();
      this.write("INFO", `${name}.end`, {
        ...attributes,
        "krampus.span_id": spanId,
        "krampus.duration_ms": Math.max(0, this.clock().getTime() - started),
        "krampus.outcome": "ok",
      });
      return result;
    } catch (error) {
      this.write("ERROR", `${name}.error`, {
        ...attributes,
        "krampus.span_id": spanId,
        "krampus.duration_ms": Math.max(0, this.clock().getTime() - started),
        "krampus.outcome": "error",
        "error.message": error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  private write(severity: "INFO" | "WARN" | "ERROR", body: string, attributes: OtelAttributes): void {
    const now = this.clock();
    const record = {
      timestamp: now.toISOString(),
      observed_time_unix_nano: String(BigInt(now.getTime()) * 1_000_000n),
      severity_text: severity,
      body,
      "service.name": this.service,
      trace_id: this.traceId,
      span_id: randomBytes(8).toString("hex"),
      attributes: sanitize({ ...this.baseAttributes, ...attributes }),
    };
    mkdirSync(dirname(this.logPath), { recursive: true });
    appendFileSync(this.logPath, `${JSON.stringify(record)}\n`, "utf8");
  }
}
