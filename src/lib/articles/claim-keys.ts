import { createHash } from "node:crypto";
import type { ExtractedClaim } from "../db/schema";

export type Verification = "unverified" | "verified" | "disputed" | "outdated";

export interface TopicClaim {
  /** Stable reference used for citations: derived from the source and the claim text, so removing other claims doesn't change it. */
  key: string;
  claim: string;
  quote?: string;
  sourceId: string;
  sourceTitle: string;
  publisher: string | null;
  publishedDate: string | null;
  url: string;
  verification: Verification;
}

export function claimKey(sourceId: string, claim: string): string {
  return createHash("sha1").update(`${sourceId}\n${claim.trim()}`).digest("hex").slice(0, 8);
}

interface SourceLike {
  id: string;
  title: string | null;
  publisher: string | null;
  publishedDate: string | null;
  url: string;
  verificationStatus: Verification;
  extractedClaims: ExtractedClaim[];
}

/** Flattens saved sources into citable claims (all of them, whatever the source's verification status). */
export function claimsFromSources(rows: SourceLike[]): TopicClaim[] {
  const seen = new Set<string>();
  const out: TopicClaim[] = [];
  for (const s of rows) {
    for (const c of s.extractedClaims) {
      const key = claimKey(s.id, c.claim);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        claim: c.claim.trim(),
        quote: c.quote,
        sourceId: s.id,
        sourceTitle: s.title || s.url,
        publisher: s.publisher,
        publishedDate: s.publishedDate,
        url: s.url,
        verification: s.verificationStatus,
      });
    }
  }
  return out;
}

/** Claims the AI may draw on: not from sources the editor marked disputed or outdated. */
export const isUsableClaim = (c: TopicClaim) => c.verification !== "disputed" && c.verification !== "outdated";
