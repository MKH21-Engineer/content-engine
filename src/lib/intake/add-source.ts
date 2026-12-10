import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import { sources, topics, type ExtractedClaim } from "../db/schema";
import { safeFetchHtml, type FetchedPage } from "../extract/safe-fetch";
import { parsePage } from "../extract/page";
import { verifyClaims } from "../extract/claims";
import { assertPublicHttpUrl } from "../extract/url-guard";
import { getClaimExtractor, type ClaimExtractor } from "../ai/claim-extractor";
import { isTemporaryAiFailure } from "../ai/errors";
import { RulesClaimExtractor } from "../ai/rules-extractor";

export class DuplicateSourceError extends Error {}
export class TopicNotFoundError extends Error {}

export interface AddSourceDeps {
  fetchPage: (url: string) => Promise<FetchedPage>;
  extractor: ClaimExtractor | null;
  /** When the AI is busy or unreachable, fall back to the free rules extractor instead of failing. Default: on. */
  fallbackToRules: boolean;
}

export interface AddSourceResult {
  source: typeof sources.$inferSelect;
  /** Plain-language notes for the editor (what was and wasn't extracted). */
  notes: string[];
}

/**
 * Add a source to a topic. With `fetch: true` (default) the page is fetched, metadata is read, and claims are
 * extracted and verified against the page text. With `fetch: false` only the link is saved.
 * Fetch/extraction failures throw (nothing is saved) so the editor can retry or choose "save link only".
 */
export async function addSource(
  input: { topicId: string; url: string; fetch?: boolean },
  deps: Partial<AddSourceDeps> = {},
): Promise<AddSourceResult> {
  const {
    fetchPage = safeFetchHtml,
    extractor = getClaimExtractor(),
    fallbackToRules = process.env.AI_FALLBACK_TO_RULES?.trim().toLowerCase() !== "false",
  } = deps;
  const shouldFetch = input.fetch ?? true;

  const [topic] = await db.select().from(topics).where(eq(topics.id, input.topicId)).limit(1);
  if (!topic) throw new TopicNotFoundError("That topic doesn't exist.");

  const url = assertPublicHttpUrl(input.url).toString();
  const [dup] = await db
    .select({ id: sources.id })
    .from(sources)
    .where(and(eq(sources.topicId, input.topicId), eq(sources.url, url)))
    .limit(1);
  if (dup) throw new DuplicateSourceError("That link is already saved for this topic.");

  const notes: string[] = [];
  let values: Partial<typeof sources.$inferInsert> = {};

  if (shouldFetch) {
    const page = await fetchPage(url);
    const parsed = parsePage(page.html, page.finalUrl);
    values = {
      title: parsed.title,
      publisher: parsed.publisher,
      publishedDate: parsed.publishedDate,
      fetchedAt: new Date(),
    };
    if (!parsed.publishedDate) notes.push("No publish date found on the page. Add one if you know it.");
    if (parsed.truncated) notes.push("The page was long, so only the first part was read for claims.");

    if (!extractor) {
      notes.push("Claim extraction is switched off, so only the link and details were saved. Add claims by hand.");
    } else {
      const request = { url: page.finalUrl, title: parsed.title, pageText: parsed.text, topicTitle: topic.title };
      let candidates;
      let usedRules = extractor.name === "rules";
      try {
        candidates = await extractor.extract(request);
      } catch (err) {
        if (!fallbackToRules || usedRules || !isTemporaryAiFailure(err)) throw err;
        console.warn("[ai] AI extraction unavailable, falling back to rules:", err instanceof Error ? err.message : err);
        candidates = await new RulesClaimExtractor().extract(request);
        usedRules = true;
        notes.push("The AI provider was busy or unreachable, so these claims were picked by simple rules instead.");
      }
      const { claims, dropped } = verifyClaims(candidates, parsed.text);
      values.extractedClaims = claims as ExtractedClaim[];
      if (usedRules)
        notes.push("Claims picked by simple rules (numbers, dates, versions) aren't AI-checked. Review them and remove any that don't matter.");
      notes.push(`Found ${claims.length} claim${claims.length === 1 ? "" : "s"} with exact quotes from the page.`);
      if (dropped > 0)
        notes.push(`${dropped} proposed claim${dropped === 1 ? " was" : "s were"} discarded because the quote couldn't be found in the page.`);
      if (claims.length === 0) notes.push("No usable claims were found. You can add them by hand.");
    }
  } else {
    notes.push("Saved the link only. Add the title, date and claims by hand.");
  }

  const [source] = await db
    .insert(sources)
    .values({ topicId: input.topicId, url, ...values })
    .returning();
  return { source, notes };
}
