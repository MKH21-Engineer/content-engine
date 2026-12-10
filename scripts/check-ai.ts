// Quick end-to-end check of claim extraction: npm run check:ai
// Uses whichever provider your .env selects (Anthropic, a free OpenAI-compatible one, or the built-in rules).
// AI providers get a tiny built-in text (a few hundred tokens). The rules extractor needs no network.
import { getClaimExtractor } from "../src/lib/ai/claim-extractor";
import { describeAiError } from "../src/lib/ai/errors";
import { verifyClaims } from "../src/lib/extract/claims";

const SAMPLE =
  "Release notes for Renderer 4.2. Version 4.2 shipped on March 3, 2025. " +
  "The new renderer is up to 3x faster than the old one on typical scenes. " +
  "The legacy rendering path is deprecated and will be removed in version 5.0.";

async function main() {
  const extractor = getClaimExtractor();
  const model = process.env.AI_MODEL?.trim() || process.env.ANTHROPIC_MODEL?.trim() || "(default)";
  console.log(`Provider: ${extractor.name}${extractor.name === "rules" ? "" : `, model: ${model}`}`);

  const candidates = await extractor.extract({
    url: "https://example.com/release-notes",
    title: "Renderer 4.2 release notes",
    pageText: SAMPLE,
    topicTitle: "Renderer performance",
  });
  const { claims, dropped } = verifyClaims(candidates, SAMPLE);
  console.log(`Proposed ${candidates.length} claim(s): ${claims.length} verified against the text, ${dropped} discarded.`);
  for (const c of claims) console.log(` - ${c.claim}${c.quote && c.quote !== c.claim ? `\n   quote: "${c.quote}"` : ""}`);
  if (claims.length === 0) {
    console.error("No verified claims came back. For an AI provider, run the check again; if it repeats, try a more capable model.");
    process.exit(2);
  }
  console.log(`OK: claim extraction is working (${extractor.name}).`);
}

main().catch((err) => {
  const info = describeAiError(err);
  console.error(info ? `FAILED: ${info.message}` : err);
  process.exit(1);
});
