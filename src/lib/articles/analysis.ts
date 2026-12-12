import type { DraftBlockData, DraftSectionData } from "../db/schema";
import type { TopicClaim } from "./claim-keys";

export type BlockIssue = "no_citation" | "unknown_claim" | "unsupported_number" | "source_disputed";

export const ISSUE_LABELS: Record<BlockIssue, string> = {
  no_citation: "No source is cited for this statement.",
  unknown_claim: "Cites a claim that has since been removed.",
  unsupported_number: "Contains numbers that aren't in the cited claims",
  source_disputed: "Cites a source marked disputed or outdated.",
};

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const normalizeNumber = (n: string) => n.replace(/,/g, "");
const numbersIn = (text: string) => (text.match(NUMBER) ?? []).map(normalizeNumber);

/** Numbers (including years) written in `text` that never appear in `support`. Guards against invented statistics. */
export function findUnsupportedNumbers(text: string, support: string): string[] {
  const allowed = new Set(numbersIn(support));
  return [...new Set(numbersIn(text).filter((n) => !allowed.has(n)))];
}

export interface BlockAnalysis {
  issues: BlockIssue[];
  /** The claims this block cites that still exist. */
  claims: TopicClaim[];
  unsupportedNumbers: string[];
}

export interface DraftAnalysis {
  sections: { blocks: BlockAnalysis[] }[];
  /** Blocks with at least one issue. This is the `unsourcedClaimCount` the approval gate reads. */
  flaggedBlocks: number;
  /** Distinct cited sources the editor hasn't marked Verified yet. */
  unverifiedSources: TopicClaim[];
  /** "Your turn" prompts still waiting for the author's own experience. */
  openPlaceholders: number;
  /** Fact blocks the AI fact-check marked overstated or unsupported that the editor hasn't resolved or dismissed. */
  qaConcerns: number;
  wordCount: number;
}

function analyzeBlock(block: DraftBlockData, byKey: Map<string, TopicClaim>): BlockAnalysis {
  // Open prompts and the author's own words aren't claims about sources, so the source checks don't apply.
  if (block.kind === "experience" || block.kind === "own") return { issues: [], claims: [], unsupportedNumbers: [] };

  const claims = block.cites.map((k) => byKey.get(k)).filter((c): c is TopicClaim => !!c);
  const issues: BlockIssue[] = [];
  if (block.kind === "fact") {
    if (block.cites.length === 0) issues.push("no_citation");
    else if (block.cites.some((k) => !byKey.has(k))) issues.push("unknown_claim");
    if (claims.some((c) => c.verification === "disputed" || c.verification === "outdated")) issues.push("source_disputed");
  }
  // Facts and framing alike: any number must come from a cited claim.
  const support = claims.map((c) => `${c.claim} ${c.quote ?? ""}`).join(" ");
  const unsupportedNumbers = findUnsupportedNumbers(block.text, support);
  if (unsupportedNumbers.length > 0) issues.push("unsupported_number");
  return { issues, claims, unsupportedNumbers };
}

export function analyzeDraft(sections: DraftSectionData[], byKey: Map<string, TopicClaim>): DraftAnalysis {
  const analyzed = sections.map((s) => ({ blocks: s.blocks.map((b) => analyzeBlock(b, byKey)) }));
  const unverified = new Map<string, TopicClaim>();
  let flaggedBlocks = 0;
  let openPlaceholders = 0;
  let qaConcerns = 0;
  let words = 0;
  sections.forEach((s, si) =>
    s.blocks.forEach((b, bi) => {
      const a = analyzed[si].blocks[bi];
      if (a.issues.length > 0) flaggedBlocks++;
      if (b.kind === "experience") openPlaceholders++;
      else words += b.text.split(/\s+/).filter(Boolean).length;
      if (b.kind === "fact" && b.qa && b.qa.verdict !== "supported" && !b.qa.dismissed) qaConcerns++;
      for (const c of a.claims) if (c.verification !== "verified" && !unverified.has(c.sourceId)) unverified.set(c.sourceId, c);
    }),
  );
  return { sections: analyzed, flaggedBlocks, unverifiedSources: [...unverified.values()], openPlaceholders, qaConcerns, wordCount: words };
}

/** Distinct claims cited anywhere in the draft (for the article_sources trail). */
export function citedClaims(sections: DraftSectionData[], byKey: Map<string, TopicClaim>): TopicClaim[] {
  const seen = new Map<string, TopicClaim>();
  for (const s of sections)
    for (const b of s.blocks)
      if (b.kind === "fact")
        for (const k of b.cites) {
          const c = byKey.get(k);
          if (c) seen.set(c.key, c);
        }
  return [...seen.values()];
}
