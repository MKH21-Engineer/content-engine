import { eq } from "drizzle-orm";
import { db } from "../db/client";
import { articleRevisions, articles, sources, type DraftSectionData } from "../db/schema";
import { getJsonGenerator } from "../ai/json-generator";
import { canApprove, canTransition, type ArticleGateInput, type ArticleStatus, type GateResult } from "../guardrails/article-state";
import { analyzeDraft, type DraftAnalysis } from "./analysis";
import { addBlock, deleteBlock, dismissQa, moveBlock, renameSection, updateBlock, type EditableKind } from "./editing";
import { ApprovalBlockedError, ArticleLockedError, EditError, StaleDraftError } from "./errors";
import { QA_JSON_SCHEMA, QA_SYSTEM, applyQa, buildQaInput, qaResultSchema } from "./qa";
import { EDITABLE_STATUSES, getArticle, loadTopicClaims, persistDraft, type GenerateDeps } from "./service";

type Article = typeof articles.$inferSelect;

/**
 * The guardrail inputs for an article, from the real state of its draft. The factual-uncertainty flag is passed as false
 * because its causes are reported individually (uncited blocks, AI concerns), so each reason appears once.
 * Used by both the approval gate and the publish gate.
 */
export function gateInput(article: Article, analysis: DraftAnalysis): ArticleGateInput {
  return {
    status: article.status,
    factualUncertaintyFlag: false,
    requiresSensitiveReview: article.requiresSensitiveReview,
    sensitiveReviewCompleted: article.sensitiveReviewCompletedAt !== null,
    unsourcedClaimCount: analysis.flaggedBlocks,
    unverifiedSourceCount: analysis.unverifiedSources.length,
    openPlaceholderCount: analysis.openPlaceholders,
    qaConcernCount: analysis.qaConcerns,
  };
}

export function evaluateGate(article: Article, analysis: DraftAnalysis): GateResult {
  if (article.blocks.length === 0) return { ok: false, reasons: ["There is no draft yet."] };
  return canApprove(gateInput(article, analysis));
}

async function editable(articleId: string): Promise<Article> {
  const article = await getArticle(articleId);
  if (!EDITABLE_STATUSES.has(article.status)) throw new ArticleLockedError();
  return article;
}

/**
 * Applies a human edit to the draft. `version` is the page's copy of article.updatedAt: if the draft changed since the
 * page loaded, edits by position could hit the wrong block, so the edit is refused.
 */
export async function editDraft(
  articleId: string,
  version: string,
  edit: (sections: DraftSectionData[]) => DraftSectionData[],
  summary: string,
): Promise<DraftAnalysis> {
  const article = await editable(articleId);
  if (version !== article.updatedAt.toISOString()) throw new StaleDraftError();
  const all = article.topicId ? await loadTopicClaims(article.topicId) : [];
  return persistDraft(article, article.title, edit(article.blocks), "human", all, { summary });
}

export const saveBlock = (id: string, v: string, si: number, bi: number, patch: { text: string; kind?: EditableKind; cites?: string[] }) =>
  editDraft(id, v, (s) => updateBlock(s, si, bi, patch), `Edited a block in section ${si + 1}.`);
export const removeBlock = (id: string, v: string, si: number, bi: number) =>
  editDraft(id, v, (s) => deleteBlock(s, si, bi), `Deleted a block from section ${si + 1}.`);
export const insertBlock = (id: string, v: string, si: number, kind: EditableKind, text: string, cites: string[]) =>
  editDraft(id, v, (s) => addBlock(s, si, kind, text, cites), `Added a block to section ${si + 1}.`);
export const shiftBlock = (id: string, v: string, si: number, bi: number, dir: -1 | 1) =>
  editDraft(id, v, (s) => moveBlock(s, si, bi, dir), `Moved a block in section ${si + 1}.`);
export const retitleSection = (id: string, v: string, si: number, heading: string) =>
  editDraft(id, v, (s) => renameSection(s, si, heading), `Renamed section ${si + 1}.`);
export const dismissNote = (id: string, v: string, si: number, bi: number) =>
  editDraft(id, v, (s) => dismissQa(s, si, bi), `Dismissed an AI fact-check note in section ${si + 1}.`);

/** Asks the AI to check every cited fact block against its claims. Results are advisory notes the editor must resolve or dismiss. */
export async function runFactCheck(articleId: string, deps: GenerateDeps = {}) {
  const article = await editable(articleId);
  const version = article.updatedAt.toISOString();
  const all = article.topicId ? await loadTopicClaims(article.topicId) : [];
  const byKey = new Map(all.map((c) => [c.key, c]));
  const { user, ids } = buildQaInput(article.blocks, byKey);
  if (ids.length === 0) return { checked: 0, concerns: 0, model: null, notes: ["Nothing to check yet: there are no fact blocks with a source."] };

  const generator = deps.generator ?? getJsonGenerator();
  const { data, model } = await generator.generate({ system: QA_SYSTEM, user, schema: qaResultSchema, jsonSchema: QA_JSON_SCHEMA, maxTokens: 3000 });

  const fresh = await getArticle(articleId); // the AI call takes a while; make sure positions still line up
  if (fresh.updatedAt.toISOString() !== version) throw new StaleDraftError();
  const sections = applyQa(fresh.blocks, data.results.filter((r) => ids.includes(r.id)));
  const analysis = analyzeDraft(sections, byKey);
  await persistDraft(fresh, fresh.title, sections, `ai:${model}`, all, {
    summary: `AI fact-check: ${ids.length} block${ids.length === 1 ? "" : "s"} checked, ${analysis.qaConcerns} concern${analysis.qaConcerns === 1 ? "" : "s"}.`,
    contentChanged: false,
  });
  const notes = [
    `Checked ${ids.length} block${ids.length === 1 ? "" : "s"} with ${model}.`,
    analysis.qaConcerns > 0 ? `${analysis.qaConcerns} need${analysis.qaConcerns === 1 ? "s" : ""} your attention. Edit the block or dismiss the note.` : "No concerns found. The AI can miss things, so keep reading the sources.",
  ];
  return { checked: ids.length, concerns: analysis.qaConcerns, model, notes };
}

/** Moves the article to a new status and logs it in the revision history. */
export async function transition(article: Article, to: ArticleStatus, summary: string) {
  if (!canTransition(article.status, to)) throw new EditError(`An article that is ${article.status.replace("_", " ")} can't move to ${to.replace("_", " ")}.`);
  await db.transaction(async (tx) => {
    await tx.insert(articleRevisions).values({ articleId: article.id, bodySnapshot: article.body, editor: "human", diffSummary: summary });
    await tx.update(articles).set({ status: to, updatedAt: new Date() }).where(eq(articles.id, article.id));
  });
}

export async function submitForReview(articleId: string) {
  const article = await getArticle(articleId);
  if (article.blocks.length === 0) throw new EditError("Write a draft first.");
  await transition(article, "in_review", "Submitted for review.");
}

export async function requestChanges(articleId: string) {
  const article = await getArticle(articleId);
  await transition(article, "changes_requested", article.status === "approved" ? "Approval withdrawn: sent back for changes." : "Sent back for changes.");
}

/** Approves only if the gate allows it, using the draft's current state. Throws ApprovalBlockedError listing everything in the way. */
export async function approveArticle(articleId: string) {
  const article = await getArticle(articleId);
  const all = article.topicId ? await loadTopicClaims(article.topicId) : [];
  const gate = evaluateGate(article, analyzeDraft(article.blocks, new Map(all.map((c) => [c.key, c]))));
  if (!gate.ok) throw new ApprovalBlockedError(gate.reasons);
  await transition(article, "approved", "Approved.");
}

/** Marks an article as containing sensitive claims (legal, financial, health, safety) and whether they have been reviewed. */
export async function setSensitive(articleId: string, input: { requires: boolean; reviewed: boolean }) {
  await editable(articleId);
  await db
    .update(articles)
    .set({
      requiresSensitiveReview: input.requires,
      sensitiveReviewCompletedAt: input.requires && input.reviewed ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(articles.id, articleId));
}

/** Updates a source's verification status (the editor checked the page). */
export async function setSourceVerification(sourceId: string, status: "unverified" | "verified" | "disputed" | "outdated") {
  await db.update(sources).set({ verificationStatus: status }).where(eq(sources.id, sourceId));
}
