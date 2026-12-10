import type { Candidate } from "../extract/claims";
import type { ClaimExtractor, ExtractInput } from "./types";

/**
 * Free, offline fallback: picks sentences that look like checkable facts (numbers, dates, versions,
 * release language) using simple rules. No AI and no network. Each claim is an exact sentence from the page,
 * so it always passes quote verification. The editor reviews and removes what isn't useful.
 */

const STOPWORDS = new Set([
  "that", "this", "with", "from", "your", "have", "what", "when", "which", "their", "about", "into", "more",
  "than", "then", "them", "they", "will", "would", "could", "should", "using", "make", "makes", "good", "best",
]);

const NOISE = /\b(cookies?|subscribe|newsletter|sign up|log ?in|privacy policy|all rights reserved|copyright|click here|read more|share this|follow us|terms of (use|service)|advertisement)\b/i;

const NUMERIC_SIGNALS: RegExp[] = [
  /\b\d+(?:\.\d+)?\s?%/, // percentages
  /\b\d+(?:\.\d+)?\s?[x×](?![a-z])/i, // multipliers like 3x
  /\bv?\d+\.\d+(?:\.\d+)?\b/, // versions and decimals
  /\b(?:19|20)\d{2}\b/, // years
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/i, // dates
  /[$€£]\s?\d/, // prices
  /\b\d+(?:[.,]\d+)?\s?(?:ms|fps|px|kb|mb|gb|hz|seconds?|minutes?|hours?|days?|weeks?|months?|frames?)\b/i,
  /\b\d{1,3}(?:,\d{3})+\b/, // large numbers
];

const FACT_WORDS =
  /\b(released?|introduced?|announced?|launched?|deprecated?|removed?|supports?|requires?|defaults?|according to|study|research|found that|measured|benchmark|average|recommended?|specification|guideline)\b/i;

// Real sentences end with punctuation; table rows, file listings and nav labels usually don't.
const SENTENCE_END = /[.!]["”')\]]?$/;

const MAX_CLAIMS = 12;
const MIN_CHARS = 30;
const MAX_CHARS = 300;

function topicKeywords(title: string): string[] {
  return [...new Set(title.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])].filter((w) => !STOPWORDS.has(w));
}

function sentencesOf(pageText: string): string[] {
  const out: string[] = [];
  for (const line of pageText.split("\n")) {
    for (const s of line.split(/(?<=[.!?])\s+(?=[A-Z0-9"“'(\[])/)) {
      const t = s.trim();
      if (t) out.push(t);
    }
  }
  return out;
}

export class RulesClaimExtractor implements ClaimExtractor {
  readonly name = "rules" as const;

  async extract({ pageText, topicTitle }: ExtractInput): Promise<Candidate[]> {
    const keywords = topicKeywords(topicTitle);
    const seen = new Set<string>();
    const scored: { index: number; score: number; text: string }[] = [];

    sentencesOf(pageText).forEach((s, index) => {
      if (s.length < MIN_CHARS || s.length > MAX_CHARS) return;
      if (!SENTENCE_END.test(s) || NOISE.test(s) || s.split(/\s+/).length < 5) return;
      const key = s.toLowerCase();
      if (seen.has(key)) return;

      const numeric = NUMERIC_SIGNALS.filter((re) => re.test(s)).length;
      const factWord = FACT_WORDS.test(s);
      const lower = s.toLowerCase();
      const overlap = Math.min(3, keywords.filter((k) => lower.includes(k)).length);
      if (numeric === 0 && !(factWord && overlap >= 1)) return;

      seen.add(key);
      scored.push({ index, score: numeric * 2 + (factWord ? 1 : 0) + overlap, text: s });
    });

    return scored
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, MAX_CLAIMS)
      .sort((a, b) => a.index - b.index)
      .map(({ text }) => ({ claim: text, quote: text }));
  }
}
