import { describe, it, expect } from "vitest";
import { verifyClaims, normalizeForMatch } from "./claims";

const page = `Version 4.2 shipped on March 3, 2025.
The new renderer is “up to 3× faster” than the old one on typical scenes — measured on an M2 laptop.
Our team doesn't recommend using the legacy path.`;

describe("verifyClaims", () => {
  it("keeps claims whose quote appears in the page (despite curly quotes, dashes, spacing)", () => {
    const r = verifyClaims(
      [
        { claim: "The renderer is up to 3x faster.", quote: 'The new renderer is "up to 3×  faster" than the old one on typical scenes' },
        { claim: "Legacy path discouraged.", quote: "Our team doesn't   recommend using the legacy path." },
      ],
      page,
    );
    expect(r.claims).toHaveLength(2);
    expect(r.dropped).toBe(0);
  });

  it("drops claims whose quote is not in the page", () => {
    const r = verifyClaims([{ claim: "Fabricated benchmark.", quote: "Rendering is 10x faster on every GPU we tested" }], page);
    expect(r.claims).toHaveLength(0);
    expect(r.dropped).toBe(1);
  });

  it("drops too-short and too-long quotes", () => {
    const long = page.repeat(3);
    const r = verifyClaims(
      [
        { claim: "short", quote: "Version 4.2" },
        { claim: "long", quote: long },
      ],
      long,
    );
    expect(r.claims).toHaveLength(0);
    expect(r.dropped).toBe(2);
  });

  it("drops empty claims and de-duplicates by quote", () => {
    const q = "Version 4.2 shipped on March 3, 2025.";
    const r = verifyClaims(
      [{ claim: "  ", quote: q }, { claim: "Shipped March 3.", quote: q }, { claim: "Same quote again.", quote: q }],
      page,
    );
    expect(r.claims).toHaveLength(1);
    expect(r.claims[0].claim).toBe("Shipped March 3.");
  });
});

describe("normalizeForMatch", () => {
  it("is case, whitespace and punctuation-style insensitive", () => {
    expect(normalizeForMatch("It’s  A\u00a0TEST — ok")).toBe("it's a test - ok");
  });
});
