import { describe, it, expect } from "vitest";
import { RulesClaimExtractor } from "./rules-extractor";
import { verifyClaims } from "../extract/claims";

const page = [
  "Easing in practice",
  "Subscribe to our newsletter for more tips and tricks every week.",
  "Version 4.2 shipped on March 3, 2025 with a rewritten renderer. Designers love good easing.",
  "The new renderer is up to 3x faster than the old one on typical scenes.",
  "Is easing really that important for product teams?",
  "In a 2024 study, 68% of engineers said handoff files were missing timing values.",
  "Motion feels natural when objects accelerate and decelerate gradually over time.",
  "The legacy rendering path is deprecated and requires version 5.0 to be removed safely.",
  "Copyright 2025 Example Inc. All rights reserved and 2025 listed.",
  "requests-2.34.2-py3-none-any.whl 73.1 kB May 14, 2026 With provenance",
  "May 13, 2026 2 release files Full provenance",
].join("\n");

const extractor = new RulesClaimExtractor();

describe("RulesClaimExtractor", () => {
  it("picks numeric and release-style facts as exact page sentences", async () => {
    const out = await extractor.extract({ url: "u", title: null, pageText: page, topicTitle: "Easing handoff renderer" });
    const claims = out.map((c) => c.claim);
    expect(claims).toContain("Version 4.2 shipped on March 3, 2025 with a rewritten renderer.");
    expect(claims).toContain("The new renderer is up to 3x faster than the old one on typical scenes.");
    expect(claims).toContain("In a 2024 study, 68% of engineers said handoff files were missing timing values.");
  });

  it("skips questions, boilerplate, and sentences with no factual signal", async () => {
    const claims = (await extractor.extract({ url: "u", title: null, pageText: page, topicTitle: "Easing" })).map((c) => c.claim);
    expect(claims.some((c) => /newsletter/i.test(c))).toBe(false);
    expect(claims.some((c) => c.endsWith("?"))).toBe(false);
    expect(claims.some((c) => /rights reserved/i.test(c))).toBe(false);
    expect(claims.some((c) => /Motion feels natural/.test(c))).toBe(false);
    expect(claims.some((c) => /release files|\.whl/.test(c))).toBe(false); // table rows / file listings
  });

  it("keeps page order and every claim passes quote verification", async () => {
    const out = await extractor.extract({ url: "u", title: null, pageText: page, topicTitle: "renderer" });
    const positions = out.map((c) => page.indexOf(c.claim));
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(verifyClaims(out, page).dropped).toBe(0);
  });

  it("returns at most 12 claims", async () => {
    const many = Array.from({ length: 40 }, (_, i) => `Release ${i + 1}.0 shipped in ${2000 + i} with measurable changes.`).join("\n");
    const out = await extractor.extract({ url: "u", title: null, pageText: many, topicTitle: "release" });
    expect(out.length).toBeLessThanOrEqual(12);
  });

  it("returns nothing for text with no facts", async () => {
    const out = await extractor.extract({ url: "u", title: null, pageText: "Motion is a feeling that grows when people care deeply about craft.", topicTitle: "motion" });
    expect(out).toEqual([]);
  });
});
