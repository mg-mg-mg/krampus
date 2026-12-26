// Sprites connector gateway transport (live mode).
// URL shape: http://sprite.internal/v1/gateway/<provider>/<connection_id>/<path>
// No Authorization header is sent: the gateway adds the stored credential, so no API key ever
// lives in the Sprite or in this repository.

import { PINECONE_API_VERSION } from "./recorder.ts";
import type { HttpTransport, TransportResult } from "./pinecone-api.ts";
import {
  DEFAULT_RETRY_POLICY,
  resilientFetch,
  type AdapterStatusTracker,
  type ResilientFetchOptions,
  type RetryPolicy,
} from "./resilience.ts";

export interface GitHubGatewayClientOptions extends Pick<ResilientFetchOptions, "fetchImpl" | "sleep" | "onRetry"> {
  gatewayBaseUrl: string;
  policy?: Partial<RetryPolicy>;
  tracker?: AdapterStatusTracker;
}

export interface GatewayTransportOptions extends GitHubGatewayClientOptions {
  apiVersion?: string;
}

export class SpritesPineconeTransport implements HttpTransport {
  private readonly baseUrl: string;
  private readonly apiVersion: string;
  private readonly options: GatewayTransportOptions;

  constructor(options: GatewayTransportOptions) {
    this.baseUrl = options.gatewayBaseUrl.replace(/\/+$/, "");
    this.apiVersion = options.apiVersion ?? PINECONE_API_VERSION;
    this.options = options;
  }

  async send(method: "GET" | "POST", path: string, body: unknown): Promise<TransportResult> {
    const result = await resilientFetch({
      ...this.options,
      policy: { ...DEFAULT_RETRY_POLICY, timeoutMs: 20000, ...this.options.policy },
      method,
      url: this.baseUrl + path,
      body,
      headers: { "X-Pinecone-Api-Version": this.apiVersion },
    });
    this.options.tracker?.record(result);
    return result;
  }
}

/** GET-only client for the GitHub OAuth connector on the Sprites gateway. */
export class GitHubGatewayClient {
  private readonly baseUrl: string;
  private readonly options: GitHubGatewayClientOptions;

  constructor(options: GitHubGatewayClientOptions) {
    this.baseUrl = options.gatewayBaseUrl.replace(/\/+$/, "");
    this.options = options;
  }

  async get(path: string): Promise<TransportResult> {
    const result = await resilientFetch({
      ...this.options,
      policy: { ...DEFAULT_RETRY_POLICY, ...this.options.policy },
      stopOnQuotaExhaustion: true,
      method: "GET",
      url: this.baseUrl + path,
      headers: { Accept: "application/vnd.github+json" },
    });
    this.options.tracker?.record(result);
    return result;
  }
}

export interface ConnectorDiscovery {
  provider: string;
  match: string;
  gatewayBaseUrl: string | null;
  raw: string;
}

function findGatewayUrl(value: unknown): string | null {
  if (value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findGatewayUrl(entry);
      if (found !== null) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  const direct = record.gateway_base_url ?? record.gatewayBaseUrl;
  if (typeof direct === "string" && direct.startsWith("http")) return direct;
  for (const nested of Object.values(record)) {
    const found = findGatewayUrl(nested);
    if (found !== null) return found;
  }
  return null;
}

function findMatch(value: unknown): string | null {
  if (value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findMatch(entry);
      if (found !== null) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.match === "string") return record.match;
  for (const nested of Object.values(record)) {
    const found = findMatch(nested);
    if (found !== null) return found;
  }
  return null;
}

/** Parses `sprite-env connectors find <provider>` output (JSON, or key/value text). */
export function parseConnectorDiscovery(provider: string, raw: string): ConnectorDiscovery {
  let match: string | null = null;
  let gatewayBaseUrl: string | null = null;
  try {
    const parsed: unknown = JSON.parse(raw);
    match = findMatch(parsed);
    gatewayBaseUrl = findGatewayUrl(parsed);
  } catch {
    match = raw.match(/"?match"?\s*[:=]\s*"([^"]+)"/)?.[1] ?? null;
    gatewayBaseUrl = raw.match(/"?gateway_base_url"?\s*[:=]\s*"([^"]+)"/)?.[1] ?? null;
  }
  return { provider, match: match ?? "unknown", gatewayBaseUrl, raw };
}

/** Runs `sprite-env connectors find <provider>` inside the Sprite. */
export async function discoverConnector(provider: string): Promise<ConnectorDiscovery> {
  const proc = Bun.spawn(["sprite-env", "connectors", "find", provider], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  return parseConnectorDiscovery(provider, stdout.trim().length > 0 ? stdout : stderr);
}
