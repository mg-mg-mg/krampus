import { expect, test } from "bun:test";
import { GitHubGatewayClient, SpritesPineconeTransport } from "../src/gateway-transport.ts";
import {
  AdapterStatusTracker,
  classifyHttpResult,
  DEFAULT_RETRY_POLICY,
  resilientFetch,
  retryDelayMs,
  retryPolicyFromEnv,
  type RetryEvent,
} from "../src/resilience.ts";

const url = "https://gateway.test";

function fake(...steps: (Response | Error)[]) {
  const calls: RequestInit[] = [];
  const delays: number[] = [];
  const events: RetryEvent[] = [];
  const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
    calls.push(init ?? {});
    const step = steps.shift();
    if (!step || step instanceof Error) throw step ?? new Error("unexpected attempt");
    return step;
  }) as typeof fetch;
  return {
    calls,
    delays,
    events,
    fetchImpl,
    method: "GET" as const,
    url,
    async sleep(ms: number) {
      delays.push(ms);
    },
    onRetry(event: RetryEvent) {
      events.push(event);
    },
  };
}

function response(status: number, headers?: Record<string, string>) {
  return new Response("{}", { status, headers: headers ?? {} });
}

test("classifies success, invalid JSON, access errors, rate limits and transient HTTP failures", () => {
  const headers = new Headers();
  expect(classifyHttpResult(200, "{}", {}, headers).kind).toBe("ok");
  expect(classifyHttpResult(200, " null ", null, headers).kind).toBe("ok");
  expect(classifyHttpResult(204, "", null, headers).kind).toBe("ok");
  expect(classifyHttpResult(200, "<html>", null, headers)).toEqual({
    kind: "invalid_response",
    detail: "non-JSON response body (HTTP 200): <html>",
  });
  for (const [status, kind] of [
    [400, "forbidden"],
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "not_found"],
    [408, "server_error"],
    [429, "rate_limited"],
    [500, "server_error"],
    [503, "server_error"],
  ] as const) {
    expect(classifyHttpResult(status, "", null, headers).kind).toBe(kind);
  }
  expect(classifyHttpResult(403, "Rate Limit", null, headers).kind).toBe("rate_limited");
  headers.set("x-ratelimit-remaining", "0");
  expect(classifyHttpResult(403, "", null, headers).kind).toBe("rate_limited");
});

test("backs off twice before success and reports each retry", async () => {
  const f = fake(response(500), response(500), response(200));
  expect(await resilientFetch(f)).toMatchObject({ attempts: 3, retries: 2, failure_kind: "ok", failure_detail: null });
  expect(f.delays).toEqual([500, 1000]);
  expect(f.events.map((event) => event.kind)).toEqual(["server_error", "server_error"]);
  expect(f.events[1]).toMatchObject({ attempt: 2, status: 500, delayMs: 1000, url });
});

test("rate limit reset, HTTP date and exponential delays respect the cap", () => {
  const delay = (headers: Record<string, string>) =>
    retryDelayMs("rate_limited", 5, new Headers(headers), DEFAULT_RETRY_POLICY);
  const reset = Math.ceil(Date.now() / 1000) + 1;
  const wait = delay({ "x-ratelimit-reset": String(reset) });
  expect(wait).toBeGreaterThan(0);
  expect(wait).toBeLessThanOrEqual(2000);
  expect(delay({ "x-ratelimit-reset": "1" })).toBe(0);
  expect(delay({ "Retry-After": new Date(0).toUTCString() })).toBe(0);
  expect(delay({ "Retry-After": "60" })).toBe(4000);
  expect(delay({})).toBe(4000);
});

test("permanent errors return immediately", async () => {
  for (const [status, kind] of [
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "not_found"],
  ] as const) {
    const f = fake(response(status));
    expect(await resilientFetch(f)).toMatchObject({ attempts: 1, failure_kind: kind });
    expect(f.calls).toHaveLength(1);
    expect(f.delays).toEqual([]);
  }
});

test("timeouts exhaust the policy without exposing exception messages", async () => {
  const error = new DOMException("private message", "TimeoutError");
  const f = fake(error, error, error);
  const result = await resilientFetch(f);
  expect(result).toMatchObject({ attempts: 3, failure_kind: "timeout", status: 0, text: "", json: null });
  expect(result.failure_detail).not.toContain("private message");
  expect(f.calls).toHaveLength(3);
});

test("each attempt aborts a pending fetch with its own signal", async () => {
  const signals: AbortSignal[] = [];
  const fetchImpl = ((_input: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) throw new Error("missing signal");
      signals.push(signal);
      signal.addEventListener("abort", () => reject(signal.reason));
    })) as typeof fetch;
  const result = await resilientFetch({
    ...fake(),
    fetchImpl,
    policy: { ...DEFAULT_RETRY_POLICY, timeoutMs: 5, maxAttempts: 2 },
  });
  expect(result).toMatchObject({ attempts: 2, failure_kind: "timeout", status: 0 });
  expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
  expect(signals[0]).not.toBe(signals[1]);
});

test("network exceptions are retried", async () => {
  const f = fake(new TypeError(), new TypeError(), new TypeError());
  expect(await resilientFetch(f)).toMatchObject({ attempts: 3, failure_kind: "network", status: 0 });
  expect(f.delays).toEqual([500, 1000]);
});

test("retries a non-JSON success response", async () => {
  const f = fake(new Response("<html>"), response(200));
  expect(await resilientFetch(f)).toMatchObject({ attempts: 2, failure_kind: "ok", json: {} });
  expect(f.events[0]?.kind).toBe("invalid_response");
});

test("exhausted 503 retains the last response", async () => {
  const f = fake(response(503), response(503), new Response("busy", { status: 503 }));
  expect(await resilientFetch(f)).toMatchObject({
    attempts: 3,
    failure_kind: "server_error",
    status: 503,
    text: "busy",
  });
  expect(f.delays).toHaveLength(2);
});

test("GitHub retries 429, prefers Retry-After and returns JSON and pagination metadata", async () => {
  const tracker = new AdapterStatusTracker("github", "oauth-connector");
  const f = fake(
    response(429, { "Retry-After": "2", "x-ratelimit-reset": "1" }),
    Response.json([{ id: 1 }], {
      headers: {
        Link: '<https://api.github.com/page/1>; rel="prev", <https://api.github.com/page/3>; rel="next"',
        "x-ratelimit-remaining": "42",
      },
    }),
  );
  const client = new GitHubGatewayClient({ ...f, gatewayBaseUrl: url, tracker });
  expect(await client.get("/repos")).toMatchObject({
    json: [{ id: 1 }],
    next_link: "https://api.github.com/page/3",
    rate_limit_remaining: 42,
  });
  expect(f.delays).toEqual([2000]);
  expect(tracker.snapshot()).toMatchObject({ requests: 1, retries: 1, rate_limit_remaining: 42 });
  for (const call of f.calls) {
    expect(call.headers).toEqual({ Accept: "application/vnd.github+json" });
    expect(call.body).toBeUndefined();
  }
});

test("Pinecone retries the same JSON request without credentials and records it once", async () => {
  const tracker = new AdapterStatusTracker("pinecone", "byok-connector");
  const f = fake(response(503), response(200));
  const transport = new SpritesPineconeTransport({ ...f, gatewayBaseUrl: url, tracker, policy: { baseDelayMs: 100 } });
  await transport.send("POST", "/indexes", { name: "test" });
  expect(f.delays).toEqual([100]);
  expect(tracker.snapshot()).toMatchObject({ requests: 1, retries: 1, failures: 0 });
  expect(f.calls).toHaveLength(2);
  for (const call of f.calls) {
    expect(call.headers).toEqual({ "X-Pinecone-Api-Version": "2026-10", "Content-Type": "application/json" });
    expect(call.body).toBe('{"name":"test"}');
  }
});

test("tracker distinguishes recovered retries, mixed results and all failures", async () => {
  const tracker = new AdapterStatusTracker("github", "oauth-connector");
  const ok = await resilientFetch(fake(response(200)));
  tracker.record(ok);
  expect(tracker.snapshot().state).toBe("ok");
  tracker.record(await resilientFetch(fake(response(500), response(200))));
  expect(tracker.snapshot()).toMatchObject({ state: "degraded", note: "2 requests · 1 retries · 0 failures" });
  const failed = new AdapterStatusTracker("pinecone", "byok-connector");
  failed.record(await resilientFetch(fake(response(404, { "x-ratelimit-remaining": "0" }))));
  failed.setTransport("vector-fallback");
  expect(failed.snapshot()).toMatchObject({ state: "failed", transport: "vector-fallback", last_status: 404 });
  failed.record(ok);
  expect(failed.snapshot()).toMatchObject({
    state: "degraded",
    last_status: 200,
    last_error: "not_found: HTTP 404",
    rate_limit_remaining: 0,
  });
});

test("environment policy defaults, overrides and clamps", () => {
  expect(retryPolicyFromEnv({})).toEqual(DEFAULT_RETRY_POLICY);
  expect(retryPolicyFromEnv({ KRAMPUS_RETRY_BASE_MS: "-1", KRAMPUS_RETRY_MAX_MS: "-5" })).toEqual(DEFAULT_RETRY_POLICY);
  expect(
    retryPolicyFromEnv({
      KRAMPUS_HTTP_TIMEOUT_MS: "",
      KRAMPUS_RETRY_MAX_ATTEMPTS: "2x",
      KRAMPUS_RETRY_BASE_MS: "NaN",
      KRAMPUS_RETRY_MAX_MS: "1.5",
    }),
  ).toEqual(DEFAULT_RETRY_POLICY);
  expect(
    retryPolicyFromEnv({
      KRAMPUS_HTTP_TIMEOUT_MS: "2000",
      KRAMPUS_RETRY_MAX_ATTEMPTS: "4",
      KRAMPUS_RETRY_BASE_MS: "50",
      KRAMPUS_RETRY_MAX_MS: "800",
    }),
  ).toEqual({ timeoutMs: 2000, maxAttempts: 4, baseDelayMs: 50, maxDelayMs: 800 });
  expect(retryPolicyFromEnv({ KRAMPUS_HTTP_TIMEOUT_MS: "1", KRAMPUS_RETRY_MAX_ATTEMPTS: "0" })).toMatchObject({
    timeoutMs: 1000,
    maxAttempts: 1,
  });
  expect(retryPolicyFromEnv({ KRAMPUS_HTTP_TIMEOUT_MS: "99999", KRAMPUS_RETRY_MAX_ATTEMPTS: "9" })).toMatchObject({
    timeoutMs: 60000,
    maxAttempts: 6,
  });
});
