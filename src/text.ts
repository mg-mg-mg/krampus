// Small text helpers shared by the rules, the repeat-offender matcher and the self-grade.

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "to",
  "of",
  "in",
  "on",
  "for",
  "and",
  "or",
  "is",
  "at",
  "by",
  "with",
  "it",
  "this",
  "that",
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
}

/** Title tokens with tiny connector words removed (used for Jaccard title overlap). */
export function titleTokens(title: string): Set<string> {
  return new Set(tokenize(title).filter((token) => !STOPWORDS.has(token)));
}

export function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 && right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) intersection += 1;
  }
  const union = left.size + right.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function normalizeTitle(title: string): string {
  return [...titleTokens(title)].sort().join(" ");
}

/**
 * Standalone numeric tokens: digits not glued to letters (so "N1", "sha256", hex doc ids
 * and URLs paths containing letters are not mistaken for copy numbers).
 */
export function extractNumbers(text: string): string[] {
  const found: string[] = [];
  const pattern = /(?<![A-Za-z0-9_.])\d+(?:\.\d+)?(?![A-Za-z0-9_])/g;
  for (const match of text.matchAll(pattern)) {
    const token = match[0];
    const value = Number(token);
    found.push(Number.isFinite(value) ? String(value) : token);
  }
  return found;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
