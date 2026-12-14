import { describe, expect, it } from "vitest";
import type { DraftSectionData } from "../db/schema";
import { claimsFromSources } from "../articles/claim-keys";
import { renderMarkdown } from "../articles/render";
import { excerptFrom, parseBody } from "./body";

describe("parseBody", () => {
  const claims = claimsFromSources([
    { id: "s1", title: "Release notes", publisher: "Example", publishedDate: "2025-03-03", url: "https://example.com/r", verificationStatus: "verified", extractedClaims: [{ claim: "Version 4.2 shipped." }] },
    { id: "s2", title: "Adobe report", publisher: null, publishedDate: null, url: "https://example.com/a", verificationStatus: "verified", extractedClaims: [{ claim: "91% use several models." }] },
  ]);
  const byKey = new Map(claims.map((c) => [c.key, c]));
  const sections: DraftSectionData[] = [
    { heading: "What shipped", blocks: [
      { kind: "fact", text: "Version 4.2 shipped.", cites: [claims[0].key] },
      { kind: "own", text: "We saw it first-hand.", cites: [] },
    ] },
    { heading: "Adoption", blocks: [{ kind: "fact", text: "Most use several models.", cites: [claims[1].key, claims[0].key] }] },
  ];
  const doc = parseBody(renderMarkdown(sections, byKey));

  it("round-trips what renderMarkdown writes", () => {
    expect(doc.sections.map((s) => s.heading)).toEqual(["What shipped", "Adoption"]);
    expect(doc.sections[0].paragraphs).toEqual([
      { text: "Version 4.2 shipped.", refs: [1] },
      { text: "We saw it first-hand.", refs: [] },
    ]);
    expect(doc.sections[1].paragraphs).toEqual([{ text: "Most use several models.", refs: [1, 2] }]);
  });
  it("reads the sources list with links", () => {
    expect(doc.sources).toEqual([
      { n: 1, label: "Release notes (Example, 2025-03-03)", url: "https://example.com/r" },
      { n: 2, label: "Adobe report", url: "https://example.com/a" },
    ]);
  });
  it("never produces a heading called Sources", () => {
    expect(doc.sections.some((s) => s.heading === "Sources")).toBe(false);
  });
});

describe("parseBody edge cases", () => {
  it("keeps only http(s) links", () => {
    const doc = parseBody("## Sources\n\n[^1]: Bad link. javascript:alert(1)\n[^2]: Fine. https://example.com/x");
    expect(doc.sources[0]).toEqual({ n: 1, label: "Bad link. javascript:alert(1)", url: null });
    expect(doc.sources[1].url).toBe("https://example.com/x");
  });
  it("treats markup in text as plain text and keeps multi-line paragraphs", () => {
    const doc = parseBody("## H\n\n<script>alert(1)</script> and *stars*\nsecond line[^1]");
    expect(doc.sections[0].paragraphs[0]).toEqual({ text: "<script>alert(1)</script> and *stars*\nsecond line", refs: [1] });
  });
  it("copes with Windows line endings and text before the first heading", () => {
    const doc = parseBody("Intro line.\r\n\r\n## One\r\n\r\nBody.");
    expect(doc.sections.map((s) => [s.heading, s.paragraphs.length])).toEqual([["", 1], ["One", 1]]);
  });
  it("returns an empty document for empty input", () => {
    expect(parseBody("")).toEqual({ sections: [], sources: [] });
  });
});

describe("excerptFrom", () => {
  it("uses the first paragraph, cut at a word boundary", () => {
    const doc = parseBody(`## H\n\n${"Easing shapes how motion feels. ".repeat(10)}`);
    const ex = excerptFrom(doc, 80);
    expect(ex.length).toBeLessThanOrEqual(81);
    expect(ex.endsWith("…")).toBe(true);
    expect(ex).not.toMatch(/\s…$/);
  });
  it("returns short paragraphs unchanged and handles empty documents", () => {
    expect(excerptFrom(parseBody("## H\n\nShort and sweet."))).toBe("Short and sweet.");
    expect(excerptFrom({ sections: [], sources: [] })).toBe("");
  });
});
