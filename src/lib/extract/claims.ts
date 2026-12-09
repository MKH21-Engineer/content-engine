import type { ExtractedClaim } from "../db/schema";

export const MAX_QUOTE_CHARS = 300;
const MIN_QUOTE_CHARS = 20;

/** Normalize text so quote matching survives curly quotes, dashes, NBSPs and whitespace differences. */
export function normalizeForMatch(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export interface Candidate {
  claim: string;
  quote: string;
}

export interface VerifiedClaims {
  claims: ExtractedClaim[];
  /** Candidates rejected because the quote wasn't found in the page, was too short, or was too long. */
  dropped: number;
}

/**
 * Structural defence against fabricated claims: a model-proposed claim is kept only if its supporting
 * quote actually appears in the fetched page text. Long quotes are rejected to keep stored excerpts short.
 */
export function verifyClaims(candidates: Candidate[], pageText: string): VerifiedClaims {
  const haystack = normalizeForMatch(pageText);
  const seen = new Set<string>();
  const claims: ExtractedClaim[] = [];
  let dropped = 0;
  for (const c of candidates) {
    const claim = c.claim.trim();
    const quote = c.quote.trim();
    const needle = normalizeForMatch(quote);
    const ok =
      claim.length > 0 &&
      quote.length >= MIN_QUOTE_CHARS &&
      quote.length <= MAX_QUOTE_CHARS &&
      haystack.includes(needle);
    if (!ok || seen.has(needle)) {
      if (!ok) dropped++;
      continue;
    }
    seen.add(needle);
    claims.push({ claim, quote });
  }
  return { claims, dropped };
}
