// Pinecone documents API (X-Pinecone-Api-Version: 2026-10) over a transport, with the
// legacy vector API kept as a fallback when the documents paths are blocked by the connector.
// Every request is recorded as a PineconeCall (recorder.ts).

import type { DocumentSearchRequest, PineconeCall, PineconeDocument, SearchMatch } from "./types.ts";
import { PINECONE_API_VERSION, type CallRecorder } from "./recorder.ts";
import type { OtelLogger } from "./logger.ts";
import { localEmbedding } from "./embedding.ts";
import type { TransportResult } from "./resilience.ts";

export type { TransportResult } from "./resilience.ts";

export interface HttpTransport {
  send(method: "GET" | "POST", path: string, body: unknown): Promise<TransportResult>;
}

export const DOCUMENT_BATCH_LIMIT = 96;

export type TransportMode = "documents" | "vector-fallback";

export interface PineconeApiOptions {
  transport: HttpTransport;
  recorder: CallRecorder;
  logger: OtelLogger;
  indexName?: string;
  apiVersion?: string;
  fallbackIndexName?: string;
  fallbackDimension?: number;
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
    // The live 2026-10 documents/search response puts requested fields at the top level
    // of each match (alongside _id, _score and _clauses); mock and older shapes nest them.
    const fieldsSource = asRecord(record.fields) ?? asRecord(record.metadata) ?? record;
    const fields: SearchMatch["fields"] = {};
    if (typeof fieldsSource.title === "string") fields.title = fieldsSource.title;
    if (typeof fieldsSource.repo === "string") fields.repo = fieldsSource.repo;
    if (typeof fieldsSource.year === "number") fields.year = fieldsSource.year;
    if (typeof fieldsSource.rule_id === "string") fields.rule_id = fieldsSource.rule_id;
    if (typeof fieldsSource.evidence_url === "string") fields.evidence_url = fieldsSource.evidence_url;
    if (typeof fieldsSource.anchor_path === "string" || fieldsSource.anchor_path === null) {
      fields.anchor_path = fieldsSource.anchor_path;
    }
    // RRF fusion details: clause ranks let the repeat matcher normalise the fused score.
    const clausesRaw = record._clauses;
    const clauses: { rank: number; score: number }[] = [];
    if (Array.isArray(clausesRaw)) {
      for (const clauseEntry of clausesRaw) {
        const clause = asRecord(clauseEntry);
        if (clause === null) continue;
        if (typeof clause.rank === "number" && typeof clause.score === "number") {
          clauses.push({ rank: clause.rank, score: clause.score });
        }
      }
    }
    matches.push(clauses.length > 0 ? { _id: id, _score: score, clauses, fields } : { _id: id, _score: score, fields });
  }
  return matches;
}

export function searchResponseDigest(matches: SearchMatch[]): PineconeCall["response_digest"] {
  return {
    match_count: matches.length,
    top: matches.slice(0, 3).map((match) => ({ _id: match._id, _score: match._score })),
  };
}

function callDetails(result: TransportResult) {
  return {
    httpStatus: result.status,
    latencyMs: result.latencyMs,
    attempts: result.attempts,
    retries: result.retries,
    failure_kind: result.failure_kind,
    rawText: result.text || JSON.stringify(result.json ?? {}),
  };
}

function checkIndexResponse(method: "GET" | "POST", result: Pick<TransportResult, "status" | "failure_kind">) {
  if (method === "POST" && result.status === 409) return;
  if (result.failure_kind !== "ok" || result.status < 200 || result.status >= 300) {
    throw new Error(
      `Pinecone connector: ${method} /indexes failed — ${result.failure_kind} (HTTP ${result.status}). Check the connector policy (name prefix krampus-) and the API key.`,
    );
  }
}

export class PineconeApi {
  transportMode: TransportMode = "documents";
  readonly indexName: string;
  readonly apiVersion: string;
  private readonly transport: HttpTransport;
  private readonly recorder: CallRecorder;
  private readonly logger: OtelLogger;
  private readonly fallbackIndexName: string;
  private readonly fallbackDimension: number;
  private fallbackReady?: Promise<unknown>;
  private readonly embed: ((text: string) => number[]) | undefined;

  constructor(options: PineconeApiOptions) {
    this.transport = options.transport;
    this.recorder = options.recorder;
    this.logger = options.logger;
    this.indexName = options.indexName ?? "krampus";
    this.apiVersion = options.apiVersion ?? PINECONE_API_VERSION;
    this.embed = options.embed;
    this.fallbackIndexName = options.fallbackIndexName ?? "krampus-vec";
    this.fallbackDimension = options.fallbackDimension ?? 512;
  }

  async listIndexes(vector = false) {
    const path = "/indexes";
    const result = await this.transport.send("GET", path, undefined);
    const names = parseIndexNames(result.json);
    this.recorder.record({
      step: vector ? "vectors.indexes.list" : "indexes.list",
      method: "GET",
      path,
      requestDigest: {},
      responseDigest: {},
      ...callDetails(result),
    });
    this.logger.info("pinecone.indexes.list", {
      "http.response.status_code": result.status,
      "url.path": path,
      "krampus.latency_ms": result.latencyMs,
      "krampus.index_count": names.length,
    });
    return { status: result.status, failure_kind: result.failure_kind, names };
  }

  async ensureIndex(): Promise<{ created: boolean; status: number }> {
    return this.ensure(false);
  }

  private ensureFallbackIndex() {
    return (this.fallbackReady ??= this.ensure(true));
  }

  private async ensure(vector: boolean) {
    const name = vector ? this.fallbackIndexName : this.indexName;
    const list = await this.listIndexes(vector);
    checkIndexResponse("GET", list);
    if (list.names.includes(name)) return { created: false, status: list.status };
    const path = "/indexes";
    const body = vector
      ? {
          name,
          dimension: this.fallbackDimension,
          metric: "cosine",
          spec: { serverless: { cloud: "aws", region: "us-east-1" } },
        }
      : {
          name,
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
      step: vector ? "vectors.indexes.create" : "indexes.create",
      method: "POST",
      path,
      requestDigest: {},
      responseDigest: {},
      ...callDetails(result),
    });
    this.logger.info("pinecone.indexes.create", {
      "http.response.status_code": result.status,
      "url.path": path,
      "krampus.latency_ms": result.latencyMs,
      "krampus.index_name": name,
    });
    checkIndexResponse("POST", result);
    const created = result.status >= 200 && result.status < 300;
    return { created, status: result.status };
  }

  private embedding(text: string) {
    return this.embed?.(text) ?? localEmbedding(text, this.fallbackDimension);
  }

  private shouldFallback(result: TransportResult) {
    return (
      (result.status === 403 && this.embed !== undefined) ||
      (result.status === 404 && (this.embed !== undefined || result.failure_kind === "not_found"))
    );
  }

  async upsertDocuments(
    namespace: string,
    documents: PineconeDocument[],
    step: "documents.upsert" | "documents.upsert.forgive",
  ): Promise<{ status: number; upserted: number; embed_total_tokens: number; transport: TransportMode }> {
    let status = 200;
    let upserted = 0;
    let embed_total_tokens = 0;
    const vector = this.transportMode === "vector-fallback";
    const path = vector
      ? `/indexes/${this.fallbackIndexName}/vectors/upsert`
      : `/indexes/${this.indexName}/namespaces/${namespace}/documents/upsert`;
    for (let offset = 0; offset < documents.length; offset += DOCUMENT_BATCH_LIMIT) {
      const batch = documents.slice(offset, offset + DOCUMENT_BATCH_LIMIT);
      let body: unknown = { documents: batch };
      if (vector) {
        await this.ensureFallbackIndex();
        const vectors = batch.map((doc) => ({
          id: doc._id,
          values: this.embedding(`${doc.title}\n${doc.body}`),
          metadata: {
            title: doc.title,
            repo: doc.repo,
            year: doc.year,
            kind: doc.kind,
            rule_id: doc.rule_id,
            evidence_url: doc.evidence_url,
            ...(doc.anchor_path === null ? {} : { anchor_path: doc.anchor_path }),
            status: doc.status,
            forgiven_count: doc.forgiven_count,
          },
        }));

        body = { vectors, namespace };
      }
      const result = await this.transport.send("POST", path, body);
      const digest = parseUpsertDigest(result.json);
      this.recorder.record({
        step: vector ? "vectors.upsert" : step,
        method: "POST",
        path,
        requestDigest: { namespace, documents: batch.length },
        responseDigest: digest,
        ...callDetails(result),
      });
      this.logger.info(vector ? "pinecone.vectors.upsert" : "pinecone.documents.upsert", {
        "http.response.status_code": result.status,
        "url.path": path,
        "krampus.latency_ms": result.latencyMs,
        "krampus.namespace": namespace,
        "krampus.documents": batch.length,
        "krampus.original_step": step,
      });
      if (!vector && this.shouldFallback(result)) {
        this.switchToVectorFallback(`documents/upsert returned HTTP ${result.status}`);
        // Replay earlier chunks too so the vector index contains the entire namespace.
        const fallback = await this.upsertDocuments(namespace, documents, step);
        return { ...fallback, embed_total_tokens: fallback.embed_total_tokens + embed_total_tokens };
      }
      if (status >= 200 && status < 300) status = result.status;
      upserted += digest.upserted_count ?? 0;
      embed_total_tokens += digest.embed_total_tokens ?? 0;
    }
    return { status, upserted, embed_total_tokens, transport: this.transportMode };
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
      responseDigest: searchResponseDigest(matches),
      ...callDetails(result),
    });
    this.logger.info("pinecone.documents.search", {
      "http.response.status_code": result.status,
      "url.path": path,
      "krampus.latency_ms": result.latencyMs,
      "krampus.namespace": namespace,
      "krampus.match_count": matches.length,
    });
    if (this.shouldFallback(result)) {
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

  private async queryVectorsFallback(
    namespace: string,
    request: DocumentSearchRequest,
  ): Promise<{ status: number; matches: SearchMatch[]; transport: TransportMode }> {
    const queryText = request.score_by[0]?.query ?? "";
    await this.ensureFallbackIndex();
    const vector = this.embedding(queryText);
    const path = `/indexes/${this.fallbackIndexName}/query`;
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
      responseDigest: searchResponseDigest(matches),
      ...callDetails(result),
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
