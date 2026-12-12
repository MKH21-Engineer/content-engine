import { desc, eq, like } from "drizzle-orm";
import { db } from "../db/client";
import {
  articleRevisions, articleSources, articles, sources, topics,
  type DraftSectionData, type OutlineData,
} from "../db/schema";
import { getJsonGenerator, type JsonGenerator } from "../ai/json-generator";
import { TopicNotFoundError } from "../intake/add-source";
import { analyzeDraft, citedClaims, type DraftAnalysis } from "./analysis";
import { claimsFromSources, isUsableClaim, type TopicClaim } from "./claim-keys";
import { ArticleLockedError, ArticleNotFoundError, NoClaimsError, NoOutlineError } from "./errors";
import {
  DRAFT_JSON_SCHEMA, DRAFT_SYSTEM, OUTLINE_JSON_SCHEMA, OUTLINE_SYSTEM,
  buildDraftInput, buildOutlineInput, sanitizeDraft, sanitizeOutline, slugify,
} from "./prompts";
import { renderMarkdown } from "./render";
import { draftSchema, outlineSchema } from "./types";

type Article = typeof articles.$inferSelect;
export interface GenerateDeps {
  generator?: JsonGenerator;
}

export const EDITABLE_STATUSES = new Set(["draft", "in_review", "changes_requested"]);

export async function loadTopicClaims(topicId: string): Promise<TopicClaim[]> {
  const rows = await db.select().from(sources).where(eq(sources.topicId, topicId));
  return claimsFromSources(rows);
}

export async function getArticle(id: string): Promise<Article> {
  const [article] = await db.select().from(articles).where(eq(articles.id, id)).limit(1);
  if (!article) throw new ArticleNotFoundError();
  return article;
}

async function uniqueSlug(title: string): Promise<string> {
  const base = slugify(title);
  const existing = new Set(
    (await db.select({ slug: articles.slug }).from(articles).where(like(articles.slug, `${base}%`))).map((r) => r.slug),
  );
  if (!existing.has(base)) return base;
  for (let n = 2; ; n++) if (!existing.has(`${base}-${n}`)) return `${base}-${n}`;
}

export async function createArticle(topicId: string, title?: string): Promise<Article> {
  const [topic] = await db.select().from(topics).where(eq(topics.id, topicId)).limit(1);
  if (!topic) throw new TopicNotFoundError("That topic doesn't exist.");
  const finalTitle = title?.trim() || topic.title;
  const [article] = await db.insert(articles).values({ topicId, title: finalTitle, slug: await uniqueSlug(finalTitle) }).returning();
  return article;
}

export async function listArticles(topicId?: string): Promise<Article[]> {
  const query = db.select().from(articles).orderBy(desc(articles.updatedAt));
  return topicId ? query.where(eq(articles.topicId, topicId)) : query;
}

async function loadForGeneration(articleId: string) {
  const article = await getArticle(articleId);
  if (!EDITABLE_STATUSES.has(article.status)) throw new ArticleLockedError();
  if (!article.topicId) throw new TopicNotFoundError("This article's topic no longer exists.");
  const [topic] = await db.select().from(topics).where(eq(topics.id, article.topicId)).limit(1);
  if (!topic) throw new TopicNotFoundError("This article's topic no longer exists.");
  const all = await loadTopicClaims(topic.id);
  return { article, topic, all, usable: all.filter(isUsableClaim) };
}

export async function generateOutline(articleId: string, deps: GenerateDeps = {}) {
  const { article, topic, usable } = await loadForGeneration(articleId);
  if (usable.length === 0) throw new NoClaimsError();

  const generator = deps.generator ?? getJsonGenerator();
  const { data, model } = await generator.generate({
    system: OUTLINE_SYSTEM,
    user: buildOutlineInput(topic, usable),
    schema: outlineSchema,
    jsonSchema: OUTLINE_JSON_SCHEMA,
    maxTokens: 3000,
  });
  const { outline, dropped } = sanitizeOutline(data, new Set(usable.map((c) => c.key)));
  await db.update(articles).set({ outline, title: outline.title, updatedAt: new Date() }).where(eq(articles.id, article.id));

  const notes = [`Outline written by ${model}. Edit it, then generate the draft.`];
  if (dropped > 0) notes.push(`${dropped} claim reference${dropped === 1 ? "" : "s"} from the model didn't match any saved claim and ${dropped === 1 ? "was" : "were"} removed.`);
  return { outline, model, notes };
}

/** Saves an outline edited by the human. */
export async function saveOutline(articleId: string, input: unknown) {
  const { article, usable } = await loadForGeneration(articleId);
  const parsed = outlineSchema.parse(input);
  const { outline } = sanitizeOutline(parsed, new Set(usable.map((c) => c.key)));
  await db.update(articles).set({ outline, title: outline.title, updatedAt: new Date() }).where(eq(articles.id, article.id));
  return outline;
}

/**
 * Stores a draft: blocks, rendered markdown, the claim-to-source trail, a revision, and the guardrail flag, in one transaction.
 * The stored factual-uncertainty flag is a summary: on whenever any block has an issue or an unresolved AI fact-check concern.
 * Changing content resets the "sensitive claims reviewed" confirmation; a fact-check run (content unchanged) doesn't.
 */
export async function persistDraft(
  article: Article,
  title: string,
  sections: DraftSectionData[],
  editor: string,
  all: TopicClaim[],
  opts: { summary?: string; contentChanged?: boolean } = {},
): Promise<DraftAnalysis> {
  const byKey = new Map(all.map((c) => [c.key, c]));
  const analysis = analyzeDraft(sections, byKey);
  const body = renderMarkdown(sections, byKey);
  const trail = citedClaims(sections, byKey).map((c) => ({ articleId: article.id, sourceId: c.sourceId, claimText: c.claim }));
  const summary =
    opts.summary ??
    `Generated draft: ${sections.length} sections, ${analysis.wordCount} words, ${analysis.flaggedBlocks} flagged block${analysis.flaggedBlocks === 1 ? "" : "s"}.`;

  await db.transaction(async (tx) => {
    await tx.delete(articleSources).where(eq(articleSources.articleId, article.id));
    if (trail.length > 0) await tx.insert(articleSources).values(trail);
    await tx.insert(articleRevisions).values({ articleId: article.id, bodySnapshot: body, editor, diffSummary: summary });
    await tx
      .update(articles)
      .set({
        blocks: sections,
        body,
        title,
        factualUncertaintyFlag: analysis.flaggedBlocks > 0 || analysis.qaConcerns > 0,
        ...(opts.contentChanged === false ? {} : { sensitiveReviewCompletedAt: null }),
        updatedAt: new Date(),
      })
      .where(eq(articles.id, article.id));
  });
  return analysis;
}

export async function generateDraft(articleId: string, deps: GenerateDeps = {}) {
  const { article, topic, all, usable } = await loadForGeneration(articleId);
  if (!article.outline) throw new NoOutlineError();
  if (usable.length === 0) throw new NoClaimsError();

  const generator = deps.generator ?? getJsonGenerator();
  const { data, model } = await generator.generate({
    system: DRAFT_SYSTEM,
    user: buildDraftInput(topic, article.outline as OutlineData, usable),
    schema: draftSchema,
    jsonSchema: DRAFT_JSON_SCHEMA,
    maxTokens: 6000,
  });
  const { sections, dropped } = sanitizeDraft(data.sections, new Set(usable.map((c) => c.key)));
  const analysis = await persistDraft(article, data.title, sections, `ai:${model}`, all);

  const notes = [`Draft written by ${model}: ${analysis.wordCount} words.`];
  if (analysis.flaggedBlocks > 0)
    notes.push(`${analysis.flaggedBlocks} block${analysis.flaggedBlocks === 1 ? " needs" : "s need"} your attention before this can be approved.`);
  if (dropped > 0) notes.push(`${dropped} claim reference${dropped === 1 ? "" : "s"} from the model didn't match any saved claim and ${dropped === 1 ? "was" : "were"} removed.`);
  return { analysis, model, notes };
}

/** Everything the article page and API need in one call. */
export async function getArticleView(id: string) {
  const article = await getArticle(id);
  const all = article.topicId ? await loadTopicClaims(article.topicId) : [];
  const byKey = new Map(all.map((c) => [c.key, c]));
  const analysis = analyzeDraft(article.blocks, byKey);
  const [topic] = article.topicId ? await db.select().from(topics).where(eq(topics.id, article.topicId)).limit(1) : [];
  const history = await db
    .select()
    .from(articleRevisions)
    .where(eq(articleRevisions.articleId, id))
    .orderBy(desc(articleRevisions.createdAt))
    .limit(12);
  return { article, topic: topic ?? null, claims: all, byKey, analysis, history, version: article.updatedAt.toISOString() };
}
