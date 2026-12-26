import { tokenize } from "./text.ts";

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

/** Only for legacy vector fallback when documents are blocked. Deterministic keyword hashing, not semantic search. */
export function localEmbedding(text: string, dims = 512): number[] {
  if (!Number.isInteger(dims) || dims < 1) throw new RangeError("Embedding dimension must be a positive integer");
  return hashEmbed(text, dims);
}
