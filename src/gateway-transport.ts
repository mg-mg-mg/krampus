// Sprites connector gateway transport (live mode).
// URL shape: http://sprite.internal/v1/gateway/<provider>/<connection_id>/<path>
// No Authorization header is sent: the gateway adds the stored credential, so no API key ever
// lives in the Sprite or in this repository.

import { PINECONE_API_VERSION } from "./recorder.ts";
import type { HttpTransport, TransportResult } from "./pinecone-api.ts";

export interface GatewayTransportOptions {
  gatewayBaseUrl: string;
  apiVersion?: string;
  fetchImpl?: typeof fetch;
}

export class SpritesPineconeTransport implements HttpTransport {
  private readonly baseUrl: string;
  private readonly apiVersion: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GatewayTransportOptions) {
    this.baseUrl = options.gatewayBaseUrl.replace(/\/+$/, "");
    this.apiVersion = options.apiVersion ?? PINECONE_API_VERSION;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async send(method: "GET" | "POST", path: string, body: unknown): Promise<TransportResult> {
    const headers: Record<string, string> = { "X-Pinecone-Api-Version": this.apiVersion };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const started = performance.now();
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text.length > 0 ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, latencyMs: Math.max(0, Math.round(performance.now() - started)), text, json };
  }
}

export interface GitHubGatewayClientOptions {
  gatewayBaseUrl: string;
  fetchImpl?: typeof fetch;
}

/** GET-only client for the GitHub OAuth connector on the Sprites gateway. */
export class GitHubGatewayClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GitHubGatewayClientOptions) {
    this.baseUrl = options.gatewayBaseUrl.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async get(path: string): Promise<TransportResult> {
    const started = performance.now();
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: "GET",
      headers: { Accept: "application/vnd.github+json" },
    });
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text.length > 0 ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, latencyMs: Math.max(0, Math.round(performance.now() - started)), text, json };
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
