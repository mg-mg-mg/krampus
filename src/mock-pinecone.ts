// In-process stand-in for the Pinecone documents API, used when MOCK=1.
// It speaks the same paths as the Sprites gateway (docs/control-room-spec.md §6) and scores with a
// transparent local heuristic: text = query-token coverage, embed = token-set Jaccard, fused by mean.
// Live runs never use this file — they call the Sprites gateway transport.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { DocumentSearchRequest, PineconeDocument, SearchMatch, VectorRecord } from "./types.ts";
import type { HttpTransport, TransportResult } from "./pinecone-api.ts";
import { tokenize } from "./text.ts";

interface MockNamespace {
  documents: Record<string, PineconeDocument>;
  vectors: Record<string, VectorRecord>;
}

interface MockIndex {
  name: string;
  namespaces: Record<string, MockNamespace>;
}

interface MockStore {
  indexes: Record<string, MockIndex>;
}

export interface MockPineconeOptions {
  storePath: string;
  /** Simulate a connector policy that blocks /documents/* (to exercise the vector fallback). */
  documentsApiForbidden?: boolean;
}

function emptyStore(): MockStore {
  return { indexes: {} };
}

function loadStore(storePath: string): MockStore {
  if (!existsSync(storePath)) return emptyStore();
  try {
    const parsed: unknown = JSON.parse(readFileSync(storePath, "utf8"));
    if (parsed !== null && typeof parsed === "object" && "indexes" in parsed) {
      return parsed as MockStore;
    }
  } catch {
    // a damaged mock store is reset; it holds no real data
  }
  return emptyStore();
}

/** Deterministic 64-dim token-hash embedding (mock only — real vectors come from Pinecone hosted embeddings). */
export function hashEmbed(text: string, dims = 64): number[] {
  const vector = Array.from({ length: dims }, () => 0);
  for (const token of tokenize(text)) {
    let hash = 2166136261;
    for (let index = 0; index < token.length; index += 1) {
      hash ^= token.charCodeAt(index);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    const slot = hash % dims;
    vector[slot] = (vector[slot] ?? 0) + 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return norm === 0 ? vector : vector.map((value) => value / norm);
}

export function cosine(left: number[], right: number[]): number {
  const length = Math.min(left.length, right.length);
  let dot = 0;
  for (let index = 0; index < length; index += 1) {
    dot += (left[index] ?? 0) * (right[index] ?? 0);
  }
  return dot;
}

const DOCS_FALLBACK_PREFIX = "documents/";

function namespaceOf(store: MockStore, indexName: string, namespace: string): MockNamespace {
  const index = store.indexes[indexName];
  if (index === undefined) throw new Error(`index ${indexName} does not exist`);
  const existing = index.namespaces[namespace];
  if (existing !== undefined) return existing;
  const created: MockNamespace = { documents: {}, vectors: {} };
  index.namespaces[namespace] = created;
  return created;
}

function matchesFilter(metadata: Record<string, unknown>, filter: Record<string, unknown> | undefined): boolean {
  if (filter === undefined) return true;
  for (const [key, condition] of Object.entries(filter)) {
    const value = metadata[key];
    if (condition !== null && typeof condition === "object" && "$eq" in (condition as Record<string, unknown>)) {
      const expected = (condition as Record<string, unknown>).$eq;
      if (value !== expected) return false;
      continue;
    }
    if (value !== condition) return false;
  }
  return true;
}

function documentScore(query: string, doc: PineconeDocument, kind: "text" | "embed"): number {
  const queryTokens = new Set(tokenize(query));
  if (queryTokens.size === 0) return 0;
  const docTokens = new Set(tokenize(`${doc.title} ${doc.body}`));
  if (kind === "text") {
    let hits = 0;
    for (const token of queryTokens) {
      if (docTokens.has(token)) hits += 1;
    }
    return hits / queryTokens.size;
  }
  let intersection = 0;
  for (const token of queryTokens) {
    if (docTokens.has(token)) intersection += 1;
  }
  const union = queryTokens.size + docTokens.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function scoreDocuments(request: DocumentSearchRequest, documents: PineconeDocument[]): SearchMatch[] {
  const scored: SearchMatch[] = [];
  for (const doc of documents) {
    const parts: number[] = [];
    for (const entry of request.score_by) {
      if (entry.type === "text" || entry.type === "embed") {
        parts.push(documentScore(entry.query, doc, entry.type));
      }
    }
    const score = parts.length === 0 ? 0 : parts.reduce((sum, value) => sum + value, 0) / parts.length;
    const fields: SearchMatch["fields"] = {};
    if (request.include_fields.includes("title")) fields.title = doc.title;
    if (request.include_fields.includes("repo")) fields.repo = doc.repo;
    if (request.include_fields.includes("year")) fields.year = doc.year;
    if (request.include_fields.includes("rule_id")) fields.rule_id = doc.rule_id;
    if (request.include_fields.includes("evidence_url")) fields.evidence_url = doc.evidence_url;
    if (request.include_fields.includes("anchor_path")) fields.anchor_path = doc.anchor_path;
    scored.push({ _id: doc._id, _score: Math.round(score * 1000) / 1000, fields });
  }
  scored.sort((left, right) =>
    right._score !== left._score ? right._score - left._score : left._id.localeCompare(right._id),
  );
  return scored.slice(0, request.top_k);
}

export class MockPineconeTransport implements HttpTransport {
  private readonly storePath: string;
  private store: MockStore;
  private readonly forbidden: boolean;

  constructor(options: MockPineconeOptions) {
    this.storePath = options.storePath;
    this.store = loadStore(options.storePath);
    this.forbidden = options.documentsApiForbidden ?? false;
  }

  private persist(): void {
    mkdirSync(dirname(this.storePath), { recursive: true });
    writeFileSync(this.storePath, `${JSON.stringify(this.store, null, 2)}\n`, "utf8");
  }

  async send(method: "GET" | "POST", path: string, body: unknown): Promise<TransportResult> {
    const started = performance.now();
    const respond = (status: number, json: unknown): TransportResult => ({
      status,
      latencyMs: Math.max(0, Math.round(performance.now() - started)),
      text: JSON.stringify(json),
      json,
    });

    if (method === "GET" && path === "/indexes") {
      const indexes = Object.values(this.store.indexes).map((index) => ({ name: index.name }));
      return respond(200, { indexes });
    }
    if (method === "POST" && path === "/indexes") {
      const request = (body ?? {}) as { name?: string };
      const name = typeof request.name === "string" ? request.name : "";
      if (name === "") return respond(400, { error: "name is required" });
      if (this.store.indexes[name] === undefined) {
        this.store.indexes[name] = { name, namespaces: {} };
        this.persist();
        return respond(201, { name });
      }
      return respond(409, { error: "index already exists" });
    }

    const match = path.match(/^\/indexes\/([^/]+)(\/.*)?$/);
    if (match === null) return respond(404, { error: `unknown path ${path}` });
    const indexName = decodeURIComponent(match[1] ?? "");
    const rest = match[2] ?? "";
    const index = this.store.indexes[indexName];
    if (index === undefined) return respond(404, { error: `index ${indexName} not found` });

    const upsertMatch = rest.match(/^\/namespaces\/([^/]+)\/documents\/upsert$/);
    if (method === "POST" && upsertMatch !== null) {
      if (this.forbidden) return respond(403, { error: "documents API is not allowed by connector policy" });
      const namespace = decodeURIComponent(upsertMatch[1] ?? "default");
      const request = (body ?? {}) as { documents?: PineconeDocument[] };
      const documents = request.documents ?? [];
      const space = namespaceOf(this.store, indexName, namespace);
      let tokens = 0;
      for (const doc of documents) {
        space.documents[doc._id] = doc;
        tokens += Math.ceil((doc.title.length + doc.body.length) / 4);
      }
      this.persist();
      return respond(202, { upserted_count: documents.length, usage: { embed_total_tokens: tokens } });
    }

    const searchMatch = rest.match(/^\/namespaces\/([^/]+)\/documents\/search$/);
    if (method === "POST" && searchMatch !== null) {
      if (this.forbidden) return respond(404, { error: "documents API is not allowed by connector policy" });
      const namespace = decodeURIComponent(searchMatch[1] ?? "default");
      const request = body as DocumentSearchRequest;
      const space = index.namespaces[namespace] ?? { documents: {}, vectors: {} };
      const candidates = Object.values(space.documents).filter((doc) =>
        matchesFilter(
          { repo: doc.repo, year: doc.year, rule_id: doc.rule_id, kind: doc.kind, status: doc.status },
          request.filter as Record<string, unknown>,
        ),
      );
      const matches = scoreDocuments(request, candidates);
      return respond(200, { matches, usage: { read_units: 1 } });
    }

    if (method === "POST" && rest === "/vectors/upsert") {
      const request = (body ?? {}) as { vectors?: VectorRecord[]; namespace?: string };
      const space = namespaceOf(this.store, indexName, request.namespace ?? "default");
      const vectors = request.vectors ?? [];
      for (const vector of vectors) space.vectors[vector.id] = vector;
      this.persist();
      return respond(200, { upserted_count: vectors.length });
    }

    if (method === "POST" && rest === "/query") {
      const request = (body ?? {}) as {
        namespace?: string;
        topK?: number;
        vector?: number[];
        filter?: Record<string, unknown>;
        includeMetadata?: boolean;
      };
      const space = index.namespaces[request.namespace ?? "default"] ?? { documents: {}, vectors: {} };
      const queryVector = request.vector ?? [];
      const scored = Object.values(space.vectors)
        .filter((vector) => matchesFilter(vector.metadata, request.filter))
        .map((vector) => ({
          id: vector.id,
          score: Math.round(cosine(queryVector, vector.values) * 1000) / 1000,
          metadata: vector.metadata,
        }))
        .sort((left, right) =>
          right.score !== left.score ? right.score - left.score : left.id.localeCompare(right.id),
        );
      return respond(200, { matches: scored.slice(0, request.topK ?? 10) });
    }

    if (path.includes(DOCS_FALLBACK_PREFIX)) return respond(404, { error: "not found" });
    return respond(404, { error: `unknown path ${path}` });
  }
}
