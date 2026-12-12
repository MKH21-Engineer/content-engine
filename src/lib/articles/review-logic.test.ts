import { describe, expect, it } from "vitest";
import type { DraftSectionData } from "../db/schema";
import { analyzeDraft } from "./analysis";
import { claimsFromSources } from "./claim-keys";
import { addBlock, deleteBlock, dismissQa, moveBlock, renameSection, updateBlock } from "./editing";
import { EditError } from "./errors";
import { applyQa, buildQaInput } from "./qa";
import { renderMarkdown } from "./render";

const draft = (): DraftSectionData[] => [
  {
    heading: "One",
    blocks: [
      { kind: "fact", text: "Version 4.2 shipped.", cites: ["aaaaaaaa"], qa: { verdict: "overstated", note: "old note" } },
      { kind: "voice", text: "Now the next part.", cites: [] },
      { kind: "experience", text: "Tell us about a handoff.", cites: [] },
    ],
  },
  { heading: "Two", blocks: [{ kind: "voice", text: "Only block.", cites: [] }] },
];

describe("updateBlock", () => {
  it("edits text and clears the AI note, without touching the original", () => {
    const original = draft();
    const next = updateBlock(original, 0, 0, { text: "  Version 4.2 shipped in March.  " });
    expect(next[0].blocks[0]).toEqual({ kind: "fact", text: "Version 4.2 shipped in March.", cites: ["aaaaaaaa"] });
    expect(original[0].blocks[0].qa?.verdict).toBe("overstated");
  });
  it("turns an open prompt into the author's own words", () => {
    const next = updateBlock(draft(), 0, 2, { text: "Last year a handoff broke our easing." });
    expect(next[0].blocks[2]).toEqual({ kind: "own", text: "Last year a handoff broke our easing.", cites: [] });
  });
  it("changes kind and citations; only facts keep citations", () => {
    const toVoice = updateBlock(draft(), 0, 0, { text: "Framing now.", kind: "voice" });
    expect(toVoice[0].blocks[0]).toEqual({ kind: "voice", text: "Framing now.", cites: [] });
    const toFact = updateBlock(draft(), 0, 1, { text: "A fact.", kind: "fact", cites: ["bbbbbbbb", "bbbbbbbb", " cccccccc "] });
    expect(toFact[0].blocks[1].cites).toEqual(["bbbbbbbb", "cccccccc"]);
  });
  it("keeps existing citations when none are given, and honours an explicit empty list", () => {
    expect(updateBlock(draft(), 0, 0, { text: "x" })[0].blocks[0].cites).toEqual(["aaaaaaaa"]);
    expect(updateBlock(draft(), 0, 0, { text: "x", cites: [] })[0].blocks[0].cites).toEqual([]);
  });
  it("rejects empty or oversized text and missing blocks", () => {
    expect(() => updateBlock(draft(), 0, 0, { text: "   " })).toThrow(EditError);
    expect(() => updateBlock(draft(), 0, 0, { text: "x".repeat(1501) })).toThrow(/under 1500/);
    expect(() => updateBlock(draft(), 5, 0, { text: "x" })).toThrow(/no longer exists/);
  });
});

describe("structure edits", () => {
  it("deletes a block, and removes a section left empty", () => {
    expect(deleteBlock(draft(), 0, 1)[0].blocks).toHaveLength(2);
    const next = deleteBlock(draft(), 1, 0);
    expect(next.map((s) => s.heading)).toEqual(["One"]);
  });
  it("adds blocks at the end of a section", () => {
    const next = addBlock(draft(), 1, "own", " My view. ");
    expect(next[1].blocks.at(-1)).toEqual({ kind: "own", text: "My view.", cites: [] });
    const fact = addBlock(draft(), 1, "fact", "A fact.", ["aaaaaaaa"]);
    expect(fact[1].blocks.at(-1)?.cites).toEqual(["aaaaaaaa"]);
    expect(addBlock(draft(), 1, "voice", "Framing.", ["aaaaaaaa"])[1].blocks.at(-1)?.cites).toEqual([]);
    expect(() => addBlock(draft(), 9, "own", "x")).toThrow(/section no longer exists/);
  });
  it("moves blocks within a section and stops at the edges", () => {
    expect(moveBlock(draft(), 0, 0, 1)[0].blocks.map((b) => b.kind)).toEqual(["voice", "fact", "experience"]);
    expect(moveBlock(draft(), 0, 0, -1)[0].blocks.map((b) => b.kind)).toEqual(["fact", "voice", "experience"]);
    expect(moveBlock(draft(), 0, 2, 1)[0].blocks.map((b) => b.kind)).toEqual(["fact", "voice", "experience"]);
  });
  it("renames sections", () => {
    expect(renameSection(draft(), 1, "  New heading ")[1].heading).toBe("New heading");
    expect(() => renameSection(draft(), 1, " ")).toThrow(EditError);
  });
  it("dismisses an AI note without changing the block", () => {
    const next = dismissQa(draft(), 0, 0);
    expect(next[0].blocks[0].qa).toEqual({ verdict: "overstated", note: "old note", dismissed: true });
    expect(dismissQa(draft(), 0, 1)[0].blocks[1].qa).toBeUndefined();
  });
});

describe("own blocks and AI notes in analysis and rendering", () => {
  const claims = claimsFromSources([
    { id: "s1", title: "T", publisher: null, publishedDate: null, url: "https://e.com", verificationStatus: "verified", extractedClaims: [{ claim: "Version 4.2 shipped." }] },
  ]);
  const byKey = new Map(claims.map((c) => [c.key, c]));
  const k = claims[0].key;

  it("exempts the author's own words from source checks but counts them as words", () => {
    const a = analyzeDraft([{ heading: "H", blocks: [{ kind: "own", text: "It took us 3 days in 2024 to fix.", cites: [] }] }], byKey);
    expect(a.flaggedBlocks).toBe(0);
    expect(a.wordCount).toBe(9);
    expect(a.openPlaceholders).toBe(0);
  });
  it("counts unresolved AI concerns only", () => {
    const blocks = (qa?: { verdict: "supported" | "overstated" | "unsupported"; note: string; dismissed?: boolean }) =>
      [{ heading: "H", blocks: [{ kind: "fact" as const, text: "Version 4.2 shipped.", cites: [k], qa }] }];
    expect(analyzeDraft(blocks(), byKey).qaConcerns).toBe(0);
    expect(analyzeDraft(blocks({ verdict: "supported", note: "" }), byKey).qaConcerns).toBe(0);
    expect(analyzeDraft(blocks({ verdict: "overstated", note: "n" }), byKey).qaConcerns).toBe(1);
    expect(analyzeDraft(blocks({ verdict: "unsupported", note: "n", dismissed: true }), byKey).qaConcerns).toBe(0);
  });
  it("renders the author's words as plain paragraphs", () => {
    const md = renderMarkdown([{ heading: "H", blocks: [{ kind: "own", text: "My own view.", cites: [] }] }], byKey);
    expect(md).toContain("My own view.\n");
    expect(md).not.toContain("[^");
  });
});

describe("fact-check input and results", () => {
  const claims = claimsFromSources([
    { id: "s1", title: "T", publisher: null, publishedDate: null, url: "https://e.com", verificationStatus: "verified", extractedClaims: [{ claim: "Up to 3x faster.", quote: "The renderer is up to 3x faster on typical scenes." }] },
  ]);
  const byKey = new Map(claims.map((c) => [c.key, c]));
  const sections: DraftSectionData[] = [
    { heading: "H", blocks: [
      { kind: "voice", text: "Framing.", cites: [] },
      { kind: "fact", text: "The renderer is always 3x faster.", cites: [claims[0].key] },
      { kind: "fact", text: "Uncited fact.", cites: [] },
      { kind: "fact", text: "Cites a removed claim.", cites: ["deadbeef"] },
    ] },
  ];

  it("only asks about cited facts whose claims still exist", () => {
    const { user, ids } = buildQaInput(sections, byKey);
    expect(ids).toEqual(["s0b1"]);
    expect(user).toContain("Block s0b1: The renderer is always 3x faster.");
    expect(user).toContain('Cited claim: Up to 3x faster. (quote: "The renderer is up to 3x faster on typical scenes.")');
  });
  it("stores verdicts on fact blocks and ignores unknown ids and non-fact blocks", () => {
    const out = applyQa(sections, [
      { id: "s0b1", verdict: "overstated", note: "  Says 'always' where the source says 'up to'.  " },
      { id: "s0b0", verdict: "unsupported", note: "ignored: not a fact block" },
      { id: "s9b9", verdict: "unsupported", note: "ignored: no such block" },
      { id: "garbage", verdict: "unsupported", note: "ignored" },
    ]);
    expect(out[0].blocks[1].qa).toEqual({ verdict: "overstated", note: "Says 'always' where the source says 'up to'." });
    expect(out[0].blocks[0].qa).toBeUndefined();
    expect(sections[0].blocks[1].qa).toBeUndefined(); // input untouched
  });
  it("clears the note for supported blocks and replaces earlier dismissals", () => {
    const first = applyQa(sections, [{ id: "s0b1", verdict: "overstated", note: "n" }]);
    const dismissed = dismissQa(first, 0, 1);
    const again = applyQa(dismissed, [{ id: "s0b1", verdict: "supported", note: "should be dropped" }]);
    expect(again[0].blocks[1].qa).toEqual({ verdict: "supported", note: "" });
  });
});
