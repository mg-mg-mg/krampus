// Pinecone documents API (X-Pinecone-Api-Version: 2026-10) over a transport, with the
// legacy vector API kept as a fallback when the documents paths are blocked by the connector.
// Every request is recorded as a PineconeCall (recorder.ts).

import type { DocumentSearchRequest, PineconeCall, PineconeDocument, SearchMatch } from "./types.ts";
import { PINECONE_API_VERSION, type CallRecorder } from "./recorder.ts";
import type { OtelLogger } from "./logger.ts";

export interface TransportResult {
  status: number;
  latencyMs: number;
  text: string;
  json: unknown;
}

export interface HttpTransport {
  send(method: "GET" | "POST", path: string, body: unknown): Promise<TransportResult>;
}

export type TransportMode = "documents" | "vector-fallback";

export interface PineconeApiOptions {
  transport: HttpTransport;
  recorder: CallRecorder;
  logger: OtelLogger;
  indexName?: string;
  apiVersion?: string;
  /** Required only for the legacy vector fallback (documents API blocked). */
  embed?: (text: string) => number[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function parseIndexNames(json: unknown): string[] {
  const root = asRecord(json);
  if (root === null) return [];
  const indexes = root.indexes;
  if (!Array.isArray(indexes)) return [];
  const names: string[] = [];
  for (const entry of indexes) {
    const record = asRecord(entry);
    const name = record?.name;
    if (typeof name === "string") names.push(name);
  }
  return names;
}

export function parseUpsertDigest(json: unknown): PineconeCall["response_digest"] {
  const root = asRecord(json);
  if (root === null) return {};
  const digest: PineconeCall["response_digest"] = {};
  const upserted = root.upserted_count ?? root.upsertedCount ?? root.upserted;
  if (typeof upserted === "number") digest.upserted_count = upserted;
  const usage = asRecord(root.usage);
  const tokens = usage?.embed_total_tokens ?? root.embed_total_tokens;
  if (typeof tokens === "number") digest.embed_total_tokens = tokens;
  return digest;
}

export function parseSearchMatches(json: unknown): SearchMatch[] {
  const root = asRecord(json);
  if (root === null) return [];
  const raw = root.matches ?? asRecord(root.result)?.matches;
  const list = Array.isArray(raw) ? raw : Array.isArray(root.result) ? root.result : [];
  const matches: SearchMatch[] = [];
  for (const entry of list) {
    const record = asRecord(entry);
    if (record === null) continue;
    const id = record._id ?? record.id;
    const score = record._score ?? record.score;
    if (typeof id !== "string" || typeof score !== "number") continue;
    const fieldsSource = asRecord(record.fields) ?? asRecord(record.metadata) ?? {};
    const fields: SearchMatch["fields"] = {};
    if (typeof fieldsSource.title === "string") fields.title = fieldsSource.title;
    if (typeof fieldsSource.repo === "string") fields.repo = fieldsSource.repo;
    if (typeof fieldsSource.year === "number") fields.year = fieldsSource.year;
    if (typeof fieldsSource.rule_id === "string") fields.rule_id = fieldsSource.rule_id;
    if (typeof fieldsSource.evidence_url === "string") fields.evidence_url = fieldsSource.evidence_url;
    if (typeof fieldsSource.anchor_path === "string" || fieldsSource.anchor_path === null) {
      fields.anchor_path = fieldsSource.anchor_path;
    }
    matches.push({ _id: id, _score: score, fields });
  }
  return matches;
}

export function searchResponseDigest(matches: SearchMatch[]): PineconeCall["response_digest"] {
  return {
    match_count: matches.length,
    top: matches.slice(0, 3).map((match) => ({ _id: match._id, _score: match._score })),
  };
}

function bodyText(result: TransportResult): string {
  if (result.text.length > 0) return result.text;
  return JSON.stringify(result.json ?? {});
}

export class PineconeApi {
  transportMode: TransportMode = "documents";
  readonly indexName: string;
  readonly apiVersion: string;
  private readonly transport: HttpTransport;
  private readonly recorder: CallRecorder;
  private readonly logger: OtelLogger;
  private readonly embed: ((text: string) => number[]) | undefined;

  constructor(options: PineconeApiOptions) {
    this.transport = options.transport;
    this.recorder = options.recorder;
    this.logger = options.logger;
    this.indexName = options.indexName ?? "krampus";
    this.apiVersion = options.apiVersion ?? PINECONE_API_VERSION;
    this.embed = options.embed;
  }

  async listIndexes(): Promise<{ status: number; names: string[] }> {
    const path = "/indexes";
    const result = await this.transport.send("GET", path, undefined);
    const names = parseIndexNames(result.json);
    this.recorder.record({
      step: "indexes.list",
      method: "GET",
      path,
      requestDigest: {},
      httpStatus: result.status,
      latencyMs: result.latencyMs,
      responseDigest: {},
      rawText: bodyText(result),
    });
    this.logger.info("pinecone.indexes.list", {
      "http.response.status_code": result.status,
      "url.path": path,
      "krampus.latency_ms": result.latencyMs,
      "krampus.index_count": names.length,
    });
    return { status: result.status, names };
  }

  async ensureIndex(): Promise<{ created: boolean; status: number }> {
    const list = await this.listIndexes();
    if (list.names.includes(this.indexName)) return { created: false, status: list.status };
    const path = "/indexes";
    const body = {
      name: this.indexName,
      deployment: { deployment_type: "managed", cloud: "aws", region: "us-east-1" },
      schema: {
        fields: {
          body: { type: "string", full_text_search: {}, embed: {} },
          title: { type: "string", full_text_search: {} },
        },
      },
    };
    const result = await this.transport.send("POST", path, body);
    this.recorder.record({
      step: "indexes.create",
      method: "POST",
      path,
      requestDigest: {},
      httpStatus: result.status,
      latencyMs: result.latencyMs,
      responseDigest: {},
      rawText: bodyText(result),
    });
    this.logger.info("pinecone.indexes.create", {
      "http.response.status_code": result.status,
      "url.path": path,
      "krampus.latency_ms": result.latencyMs,
      "krampus.index_name": this.indexName,
    });
    const created = result.status >= 200 && result.status < 300;
    return { created, status: result.status };
  }

  async upsertDocuments(
    namespace: string,
    documents: PineconeDocument[],
    step: "documents.upsert" | "documents.upsert.forgive",
  ): Promise<{ status: number; upserted: number; transport: TransportMode }> {
    if (this.transportMode === "vector-fallback") {
      return this.upsertVectorsFromDocuments(namespace, documents, step);
    }
    const path = `/indexes/${this.indexName}/namespaces/${namespace}/documents/upsert`;
    const result = await this.transport.send("POST", path, { documents });
    const digest = parseUpsertDigest(result.json);
    this.recorder.record({
      step,
      method: "POST",
      path,
      requestDigest: { namespace, documents: documents.length },
      httpStatus: result.status,
      latencyMs: result.latencyMs,
      responseDigest: digest,
      rawText: bodyText(result),
    });
    this.logger.info("pinecone.documents.upsert", {
      "http.response.status_code": result.status,
      "url.path": path,
      "krampus.latency_ms": result.latencyMs,
      "krampus.namespace": namespace,
      "krampus.documents": documents.length,
    });
    if ((result.status === 403 || result.status === 404) && this.embed !== undefined) {
      this.switchToVectorFallback(`documents/upsert returned HTTP ${result.status}`);
      return this.upsertVectorsFromDocuments(namespace, documents, step);
    }
    return { status: result.status, upserted: digest.upserted_count ?? 0, transport: "documents" };
  }

  async search(
    namespace: string,
    request: DocumentSearchRequest,
  ): Promise<{ status: number; matches: SearchMatch[]; transport: TransportMode }> {
    if (this.transportMode === "vector-fallback") {
      return this.queryVectorsFallback(namespace, request);
    }
    const path = `/indexes/${this.indexName}/namespaces/${namespace}/documents/search`;
    const result = await this.transport.send("POST", path, request);
    const matches = parseSearchMatches(result.json);
    const queryText = request.score_by[0]?.query ?? "";
    this.recorder.record({
      step: "documents.search",
      method: "POST",
      path,
      requestDigest: {
        namespace,
        query: queryText,
        score_by: request.score_by.map((entry) => entry.type),
        fusion: "rrf",
        top_k: request.top_k,
        filter: request.filter,
      },
      httpStatus: result.status,
      latencyMs: result.latencyMs,
      responseDigest: searchResponseDigest(matches),
      rawText: bodyText(result),
    });
    this.logger.info("pinecone.documents.search", {
      "http.response.status_code": result.status,
      "url.path": path,
      "krampus.latency_ms": result.latencyMs,
      "krampus.namespace": namespace,
      "krampus.match_count": matches.length,
    });
    if ((result.status === 403 || result.status === 404) && this.embed !== undefined) {
      this.switchToVectorFallback(`documents/search returned HTTP ${result.status}`);
      return this.queryVectorsFallback(namespace, request);
    }
    return { status: result.status, matches, transport: "documents" };
  }

  private switchToVectorFallback(reason: string): void {
    if (this.transportMode === "vector-fallback") return;
    this.transportMode = "vector-fallback";
    this.logger.warn("pinecone.transport.fallback", {
      "krampus.reason": reason,
      "krampus.transport": "vector-fallback",
    });
  }

  private async upsertVectorsFromDocuments(
    namespace: string,
    documents: PineconeDocument[],
    step: "documents.upsert" | "documents.upsert.forgive",
  ): Promise<{ status: number; upserted: number; transport: TransportMode }> {
    if (this.embed === undefined) {
      return { status: 0, upserted: 0, transport: this.transportMode };
    }
    const vectors = documents.map((doc) => ({
      id: doc._id,
      values: this.embed?.(`${doc.title}\n${doc.body}`) ?? [],
      metadata: {
        title: doc.title,
        repo: doc.repo,
        year: doc.year,
        kind: doc.kind,
        rule_id: doc.rule_id,
        evidence_url: doc.evidence_url,
        anchor_path: doc.anchor_path,
        status: doc.status,
        forgiven_count: doc.forgiven_count,
      },
    }));
    const path = `/indexes/${this.indexName}/vectors/upsert`;
    const result = await this.transport.send("POST", path, { vectors, namespace });
    const digest = parseUpsertDigest(result.json);
    this.recorder.record({
      step: "vectors.upsert",
      method: "POST",
      path,
      requestDigest: { namespace, documents: documents.length },
      httpStatus: result.status,
      latencyMs: result.latencyMs,
      responseDigest: digest,
      rawText: bodyText(result),
    });
    this.logger.info("pinecone.vectors.upsert", {
      "http.response.status_code": result.status,
      "url.path": path,
      "krampus.namespace": namespace,
      "krampus.documents": documents.length,
      "krampus.original_step": step,
    });
    return { status: result.status, upserted: digest.upserted_count ?? 0, transport: this.transportMode };
  }

  private async queryVectorsFallback(
    namespace: string,
    request: DocumentSearchRequest,
  ): Promise<{ status: number; matches: SearchMatch[]; transport: TransportMode }> {
    const queryText = request.score_by[0]?.query ?? "";
    const vector = this.embed?.(queryText) ?? [];
    const path = `/indexes/${this.indexName}/query`;
    const body = {
      namespace,
      topK: request.top_k,
      includeMetadata: true,
      vector,
      filter: request.filter,
    };
    const result = await this.transport.send("POST", path, body);
    const matches = parseSearchMatches(result.json);
    this.recorder.record({
      step: "vectors.query",
      method: "POST",
      path,
      requestDigest: {
        namespace,
        query: queryText,
        score_by: ["dense_vector"],
        top_k: request.top_k,
        filter: request.filter,
      },
      httpStatus: result.status,
      latencyMs: result.latencyMs,
      responseDigest: searchResponseDigest(matches),
      rawText: bodyText(result),
    });
    this.logger.info("pinecone.vectors.query", {
      "http.response.status_code": result.status,
      "url.path": path,
      "krampus.namespace": namespace,
      "krampus.match_count": matches.length,
    });
    return { status: result.status, matches, transport: "vector-fallback" };
  }
}
