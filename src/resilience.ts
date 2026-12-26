export type FailureKind =
  | "ok"
  | "rate_limited"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "server_error"
  | "timeout"
  | "network"
  | "invalid_response";

export interface TransportResult {
  status: number;
  latencyMs: number;
  text: string;
  json: unknown;
  attempts: number;
  retries: number;
  failure_kind: FailureKind;
  failure_detail: string | null;
  rate_limit_remaining: number | null;
  next_link: string | null;
}

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  timeoutMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 4000,
  timeoutMs: 15000,
};

export function retryPolicyFromEnv(env: Record<string, string | undefined>): RetryPolicy {
  function integer(value: string | undefined, fallback: number, min = 0, max?: number): number {
    if (!value || !/^-?\d+$/.test(value.trim())) return fallback;
    const n = Number(value);
    if (!Number.isSafeInteger(n)) return fallback;
    if (max === undefined) return n >= 0 ? n : fallback;
    return Math.min(max, Math.max(min, n));
  }
  const defaults = DEFAULT_RETRY_POLICY;
  return {
    maxAttempts: integer(env.KRAMPUS_RETRY_MAX_ATTEMPTS, defaults.maxAttempts, 1, 6),
    timeoutMs: integer(env.KRAMPUS_HTTP_TIMEOUT_MS, defaults.timeoutMs, 1000, 60000),
    baseDelayMs: integer(env.KRAMPUS_RETRY_BASE_MS, defaults.baseDelayMs),
    maxDelayMs: integer(env.KRAMPUS_RETRY_MAX_MS, defaults.maxDelayMs),
  };
}

export interface RetryEvent {
  attempt: number;
  status: number | null;
  kind: FailureKind;
  delayMs: number;
  detail: string;
  url: string;
}
export type SleepFn = (ms: number) => Promise<void>;

export function classifyHttpResult(
  status: number,
  text: string,
  json: unknown,
  headers: Headers,
): { kind: FailureKind; detail: string } {
  const detail = `HTTP ${status}`;
  if (status >= 200 && status < 300) {
    if (text && json === null && !/^[ \t\r\n]*null[ \t\r\n]*$/.test(text)) {
      return { kind: "invalid_response", detail: `non-JSON response body (${detail}): ${text.slice(0, 120)}` };
    }
    return { kind: "ok", detail: "" };
  }
  if (status === 401) return { kind: "unauthorized", detail: "HTTP 401 — connector credential rejected or expired" };
  if (status === 403) {
    if (headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(text)) {
      return { kind: "rate_limited", detail: "GitHub rate limit exhausted (HTTP 403)" };
    }
    return { kind: "forbidden", detail: "HTTP 403 — blocked by connector policy or insufficient scope" };
  }
  if (status === 404) return { kind: "not_found", detail };
  if (status === 408 || (status >= 500 && status < 600)) return { kind: "server_error", detail };
  if (status === 429) return { kind: "rate_limited", detail };
  return { kind: "forbidden", detail };
}

export function retryDelayMs(_kind: FailureKind, attempt: number, headers: Headers, policy: RetryPolicy): number {
  const after = headers.get("retry-after");
  let delay = NaN;
  if (after) {
    if (/^\d+$/.test(after)) delay = Number(after) * 1000;
    else if (/[a-z]/i.test(after)) delay = Date.parse(after) - Date.now();
  }
  const reset = headers.get("x-ratelimit-reset");
  if (Number.isNaN(delay) && reset && /^\d+$/.test(reset)) delay = Number(reset) * 1000 - Date.now();
  if (Number.isNaN(delay)) delay = policy.baseDelayMs * 2 ** (attempt - 1);
  return Math.min(policy.maxDelayMs, Math.max(0, delay));
}

export interface ResilientFetchOptions {
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  policy?: RetryPolicy;
  stopOnQuotaExhaustion?: boolean;
  fetchImpl?: typeof fetch;
  sleep?: SleepFn;
  onRetry?: (event: RetryEvent) => void;
}

const retryable = new Set<FailureKind>(["rate_limited", "server_error", "timeout", "network", "invalid_response"]);

export async function resilientFetch(options: ResilientFetchOptions): Promise<TransportResult> {
  const { method, url, policy = DEFAULT_RETRY_POLICY, fetchImpl = fetch, sleep = Bun.sleep, onRetry } = options;
  const headers = { ...options.headers };
  const init: RequestInit = { method, headers };
  if (method === "POST" && options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }

  for (let attempt = 1; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), policy.timeoutMs);
    const started = performance.now();
    let status = 0;
    let text = "";
    let json: unknown = null;
    let responseHeaders = new Headers();
    let kind: FailureKind;
    let detail: string;
    try {
      const response = await fetchImpl(url, { ...init, signal: controller.signal });
      text = await response.text();
      status = response.status;
      responseHeaders = response.headers;
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
      }
      ({ kind, detail } = classifyHttpResult(status, text, json, responseHeaders));
    } catch (error) {
      const name = typeof error === "object" && error !== null && "name" in error ? error.name : "";
      const timeout = controller.signal.aborted || name === "TimeoutError" || name === "AbortError";
      kind = timeout ? "timeout" : "network";
      detail = timeout ? "request timed out" : "network request failed";
    } finally {
      clearTimeout(timer);
    }

    const latencyMs = Math.max(0, Math.round(performance.now() - started));
    const remaining = responseHeaders.get("x-ratelimit-remaining");
    if (attempt < policy.maxAttempts && retryable.has(kind) && !(options.stopOnQuotaExhaustion && remaining === "0")) {
      const delayMs = retryDelayMs(kind, attempt, responseHeaders, policy);
      onRetry?.({ attempt, status, kind, delayMs, detail, url });
      await sleep(delayMs);
      continue;
    }
    return {
      status,
      latencyMs,
      text,
      json,
      attempts: attempt,
      retries: attempt - 1,
      failure_kind: kind,
      failure_detail: kind === "ok" ? null : detail,
      rate_limit_remaining: remaining && Number.isFinite(Number(remaining)) ? Number(remaining) : null,
      next_link: responseHeaders.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null,
    };
  }
}

export interface AdapterStatus {
  provider: "github" | "pinecone";
  state: "ok" | "degraded" | "failed";
  transport: string;
  requests: number;
  retries: number;
  failures: number;
  last_status: number | null;
  last_error: string | null;
  rate_limit_remaining: number | null;
  note: string;
}

export class AdapterStatusTracker {
  private readonly status: Omit<AdapterStatus, "state" | "note">;

  constructor(provider: AdapterStatus["provider"], transport: string) {
    this.status = {
      provider,
      transport,
      requests: 0,
      retries: 0,
      failures: 0,
      last_status: null,
      last_error: null,
      rate_limit_remaining: null,
    };
  }

  record(result: TransportResult): void {
    const status = this.status;
    status.requests++;
    status.retries += result.retries;
    status.last_status = result.status;
    if (result.rate_limit_remaining !== null) status.rate_limit_remaining = result.rate_limit_remaining;
    if (result.failure_kind !== "ok") {
      status.failures++;
      status.last_error = `${result.failure_kind}: HTTP ${result.status}`;
    }
  }

  setTransport(transport: string): void {
    this.status.transport = transport;
  }

  snapshot(): AdapterStatus {
    const { requests, retries, failures } = this.status;
    return {
      ...this.status,
      state: failures > 0 && failures === requests ? "failed" : failures > 0 || retries > 0 ? "degraded" : "ok",
      note: `${requests} requests · ${retries} retries · ${failures} failures`,
    };
  }
}
