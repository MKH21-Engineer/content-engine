// Test claim extraction on one real page, without the database or the admin UI:
//   npm run check:page -- https://example.com/some-article "Topic title"
import { getClaimExtractor } from "../src/lib/ai/claim-extractor";
import { AiProviderError } from "../src/lib/ai/errors";
import { describeIntakeError } from "../src/lib/intake/errors";
import { parsePage } from "../src/lib/extract/page";
import { safeFetchHtml } from "../src/lib/extract/safe-fetch";
import { verifyClaims } from "../src/lib/extract/claims";

async function main() {
  const [url, topic = "General research"] = process.argv.slice(2);
  if (!url) {
    console.error('Usage: npm run check:page -- <url> ["topic title"]');
    process.exit(1);
  }
  const page = await safeFetchHtml(url);
  const parsed = parsePage(page.html, page.finalUrl);
  console.log(`Fetched: ${page.finalUrl}`);
  console.log(`Title: ${parsed.title ?? "(none)"} | Publisher: ${parsed.publisher ?? "(none)"} | Date: ${parsed.publishedDate ?? "(none)"}`);
  console.log(`Readable text: ${parsed.text.length} characters${parsed.truncated ? " (long page, truncated)" : ""}`);

  const extractor = getClaimExtractor();
  const model = process.env.AI_MODEL?.trim() || process.env.ANTHROPIC_MODEL?.trim() || "(default)";
  const fallbacks = process.env.AI_FALLBACK_MODELS?.trim();
  console.log(`Provider: ${extractor.name}${extractor.name === "rules" ? "" : `, model: ${model}${fallbacks ? ` (fallbacks: ${fallbacks})` : ""}`}`);

  const started = Date.now();
  const candidates = await extractor.extract({ url: page.finalUrl, title: parsed.title, pageText: parsed.text, topicTitle: topic });
  const { claims, dropped } = verifyClaims(candidates, parsed.text);
  console.log(`Finished in ${((Date.now() - started) / 1000).toFixed(1)}s: ${claims.length} verified claim(s), ${dropped} discarded.`);
  claims.forEach((c, i) => console.log(`${i + 1}. ${c.claim}`));
  if (claims.length === 0) console.log("(No claims found. You can still save the source and add claims by hand.)");
}

main().catch((err) => {
  const info = describeIntakeError(err);
  console.error(`FAILED: ${info ? info.message : err}`);
  if (err instanceof AiProviderError) console.error(`Provider answered with status ${err.status}: ${err.detail.slice(0, 300)}`);
  process.exit(1);
});
