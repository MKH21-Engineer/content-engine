import { describe, expect, it } from "vitest";
import type { DraftSectionData } from "../db/schema";
import { analyzeDraft, citedClaims, findUnsupportedNumbers } from "./analysis";
import { claimKey, claimsFromSources, isUsableClaim, type TopicClaim } from "./claim-keys";
import { sanitizeDraft, sanitizeOutline, slugify } from "./prompts";
import { renderMarkdown } from "./render";

const source = (id: string, status: "unverified" | "verified" | "disputed" | "outdated", claims: { claim: string; quote?: string }[]) => ({
  id, title: `Source ${id}`, publisher: "Pub", publishedDate: "2025-03-03", url: `https://e.com/${id}`, verificationStatus: status, extractedClaims: claims,
});

const claims = claimsFromSources([
  source("s1", "verified", [{ claim: "Version 4.2 shipped on March 3, 2025.", quote: "Version 4.2 shipped on March 3, 2025." }, { claim: "The renderer is up to 3x faster." }]),
  source("s2", "unverified", [{ claim: "Adobe found 91% of professionals use more than one AI model." }]),
  source("s3", "disputed", [{ claim: "A disputed statement with 12 items." }]),
]);
const byKey = new Map(claims.map((c) => [c.key, c]));
const key = (text: string) => claims.find((c) => c.claim.includes(text))!.key;

describe("claim keys", () => {
  it("are stable, 8 hex characters, and depend on the source and the claim text", () => {
    expect(claimKey("s1", "A claim")).toMatch(/^[0-9a-f]{8}$/);
    expect(claimKey("s1", "A claim")).toBe(claimKey("s1", "  A claim "));
    expect(claimKey("s1", "A claim")).not.toBe(claimKey("s2", "A claim"));
    expect(claimKey("s1", "A claim")).not.toBe(claimKey("s1", "Another claim"));
  });
  it("flatten sources, de-duplicate, and mark which are usable", () => {
    expect(claims).toHaveLength(4);
    expect(claims.filter(isUsableClaim)).toHaveLength(3);
    const dup = claimsFromSources([source("s1", "verified", [{ claim: "Same." }, { claim: "Same." }])]);
    expect(dup).toHaveLength(1);
  });
  it("keep their key when other claims are removed", () => {
    const before = claimKey("s1", "The renderer is up to 3x faster.");
    const after = claimsFromSources([source("s1", "verified", [{ claim: "The renderer is up to 3x faster." }])])[0].key;
    expect(after).toBe(before);
  });
});

describe("findUnsupportedNumbers", () => {
  it("finds numbers missing from the support text", () => {
    expect(findUnsupportedNumbers("It is 3x faster and used by 91% in 2025.", "up to 3x faster, 91% of users")).toEqual(["2025"]);
  });
  it("ignores thousands separators and repeats", () => {
    expect(findUnsupportedNumbers("4,000,000 repos, 4,000,000 again", "depended on by 4000000+ repositories")).toEqual([]);
  });
  it("returns nothing for text without digits", () => {
    expect(findUnsupportedNumbers("No numbers here at all.", "")).toEqual([]);
  });
});

const draft = (blocks: DraftSectionData["blocks"]): DraftSectionData[] => [{ heading: "H", blocks }];

describe("analyzeDraft", () => {
  it("accepts a fact that restates its cited claim", () => {
    const a = analyzeDraft(draft([{ kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [key("4.2")] }]), byKey);
    expect(a.flaggedBlocks).toBe(0);
  });
  it("flags a fact with no citation", () => {
    const a = analyzeDraft(draft([{ kind: "fact", text: "Designers love easing.", cites: [] }]), byKey);
    expect(a.sections[0].blocks[0].issues).toEqual(["no_citation"]);
    expect(a.flaggedBlocks).toBe(1);
  });
  it("flags a citation to a claim that no longer exists", () => {
    const a = analyzeDraft(draft([{ kind: "fact", text: "Something.", cites: ["deadbeef"] }]), byKey);
    expect(a.sections[0].blocks[0].issues).toContain("unknown_claim");
  });
  it("flags invented numbers, even when a real claim is cited", () => {
    const a = analyzeDraft(draft([{ kind: "fact", text: "The renderer is up to 5x faster.", cites: [key("3x")] }]), byKey);
    expect(a.sections[0].blocks[0].issues).toEqual(["unsupported_number"]);
    expect(a.sections[0].blocks[0].unsupportedNumbers).toEqual(["5"]);
  });
  it("flags digits in framing text, which may not state facts", () => {
    const a = analyzeDraft(draft([{ kind: "voice", text: "Here are 3 things to know.", cites: [] }]), byKey);
    expect(a.sections[0].blocks[0].issues).toEqual(["unsupported_number"]);
  });
  it("flags citations to disputed sources", () => {
    const a = analyzeDraft(draft([{ kind: "fact", text: "A disputed statement with 12 items.", cites: [key("disputed")] }]), byKey);
    expect(a.sections[0].blocks[0].issues).toEqual(["source_disputed"]);
  });
  it("counts unverified sources once and open placeholders, and skips them in the word count", () => {
    const a = analyzeDraft(
      draft([
        { kind: "fact", text: "Adobe found 91% of professionals use more than one AI model.", cites: [key("Adobe")] },
        { kind: "fact", text: "Adobe found 91% of professionals use more than one AI model.", cites: [key("Adobe")] },
        { kind: "experience", text: "Tell us about a handoff that went wrong.", cites: [] },
      ]),
      byKey,
    );
    expect(a.unverifiedSources.map((c) => c.sourceId)).toEqual(["s2"]);
    expect(a.openPlaceholders).toBe(1);
    expect(a.wordCount).toBe(22);
    expect(a.flaggedBlocks).toBe(0);
  });
  it("collects the cited claims for the source trail", () => {
    const cited = citedClaims(draft([{ kind: "fact", text: "x", cites: [key("4.2"), key("4.2"), "nope"] }, { kind: "voice", text: "y", cites: [key("Adobe")] }]), byKey);
    expect(cited.map((c) => c.sourceId)).toEqual(["s1"]);
  });
});

describe("renderMarkdown", () => {
  it("numbers sources by first citation and lists them at the end", () => {
    const md = renderMarkdown(
      [
        { heading: "One", blocks: [{ kind: "fact", text: "Adobe found it.", cites: [key("Adobe")] }, { kind: "voice", text: "Now the release.", cites: [] }] },
        { heading: "Two", blocks: [{ kind: "fact", text: "It shipped.", cites: [key("4.2"), key("Adobe")] }, { kind: "experience", text: "Share your story.", cites: [] }] },
      ],
      byKey,
    );
    expect(md).toContain("## One\n\nAdobe found it.[^1]\n\nNow the release.");
    expect(md).toContain("It shipped.[^1][^2]");
    expect(md).toContain("> **Your turn:** Share your story.");
    expect(md).toContain("## Sources");
    expect(md).toContain("[^1]: Source s2 (Pub, 2025-03-03). https://e.com/s2");
    expect(md).toContain("[^2]: Source s1 (Pub, 2025-03-03). https://e.com/s1");
  });
  it("omits the sources list when nothing is cited and ignores unknown keys", () => {
    const md = renderMarkdown(draft([{ kind: "fact", text: "Claim.", cites: ["nope"] }]), byKey);
    expect(md).not.toContain("Sources");
    expect(md).not.toContain("[^");
  });
});

describe("sanitizers and slugs", () => {
  const valid = new Set(claims.filter(isUsableClaim).map((c) => c.key));
  it("drop citation keys the model invented", () => {
    const { sections, dropped } = sanitizeDraft(draft([{ kind: "fact", text: "x", cites: [key("4.2"), "invented1"] }, { kind: "voice", text: "y", cites: [key("4.2")] }]), valid);
    expect(sections[0].blocks[0].cites).toEqual([key("4.2")]);
    expect(sections[0].blocks[1].cites).toEqual([]); // only facts carry citations
    expect(dropped).toBe(1);
    const o = sanitizeOutline({ title: "T", angle: "", sections: [{ heading: "H", purpose: "", claimKeys: [key("4.2"), "invented1", key("disputed")] }] }, valid);
    expect(o.outline.sections[0].claimKeys).toEqual([key("4.2")]);
    expect(o.dropped).toBe(2);
  });
  it("slugify makes clean url slugs", () => {
    expect(slugify("Easing curves that survive hand-off to engineering!")).toBe("easing-curves-that-survive-hand-off-to-engineering");
    expect(slugify("  Café & Motion — 2026  ")).toBe("cafe-motion-2026");
    expect(slugify("!!!")).toBe("article");
  });
});

// Keep the type import used
export type { TopicClaim };
