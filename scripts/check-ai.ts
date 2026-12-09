// Quick end-to-end check of the Anthropic integration: npm run check:ai
// Runs the real extractor on a tiny built-in text (a few hundred tokens, a fraction of a cent).
import { getClaimExtractor } from "../src/lib/ai/claim-extractor";
import { describeAiError } from "../src/lib/ai/errors";
import { verifyClaims } from "../src/lib/extract/claims";

const SAMPLE =
  "Release notes for Renderer 4.2. Version 4.2 shipped on March 3, 2025. " +
  "The new renderer is up to 3x faster than the old one on typical scenes. " +
  "The legacy rendering path is deprecated and will be removed in version 5.0.";

async function main() {
  const extractor = getClaimExtractor();
  if (!extractor) {
    console.error("FAILED: ANTHROPIC_API_KEY is missing or empty in .env.");
    process.exit(1);
  }
  console.log(`Model: ${process.env.ANTHROPIC_MODEL?.trim() || "(default)"}`);
  const candidates = await extractor.extract({
    url: "https://example.com/release-notes",
    title: "Renderer 4.2 release notes",
    pageText: SAMPLE,
    topicTitle: "Renderer performance",
  });
  const { claims, dropped } = verifyClaims(candidates, SAMPLE);
  console.log(`The model proposed ${candidates.length} claim(s): ${claims.length} verified against the text, ${dropped} discarded.`);
  for (const c of claims) console.log(` - ${c.claim}\n   quote: "${c.quote}"`);
  if (claims.length === 0) {
    console.error("The API call worked, but no verified claims came back. Run the check again; if it repeats, tell Claude.");
    process.exit(2);
  }
  console.log("OK: the Anthropic integration is working.");
}

main().catch((err) => {
  const info = describeAiError(err);
  console.error(info ? `FAILED: ${info.message}` : err);
  process.exit(1);
});
