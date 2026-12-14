import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/client";
import { articleRevisions, articles, publishingJobs } from "../db/schema";
import { analyzeDraft } from "../articles/analysis";
import { EditError } from "../articles/errors";
import { gateInput } from "../articles/review";
import { getArticle, loadTopicClaims } from "../articles/service";
import { canPublish, type GateResult } from "../guardrails/article-state";
import { enqueuePublish } from "../jobs/boss";
import { excerptFrom, parseBody, type PublishedDoc } from "./body";
import { PublishBlockedError, PublishJobNotFoundError } from "./errors";

type Article = typeof articles.$inferSelect;
type Job = typeof publishingJobs.$inferSelect;

export const SITE_CHANNEL = "site";
export const DEFAULT_AI_DISCLOSURE = "Drafted with AI assistance from the cited sources, then edited, fact-checked and approved by the author.";
/** A job this far past its scheduled time and still waiting probably means the worker isn't running. */
export const OVERDUE_MS = 90_000;
const IMMEDIATE_MS = 5_000;
const PAST_TOLERANCE_MS = 60_000;
const MAX_AHEAD_MS = 365 * 24 * 3600 * 1000;

export interface PublishInput {
  author?: string;
  aiDisclosure?: string;
  seoDescription?: string;
  /** Leave out to publish now. */
  scheduledAt?: Date | null;
}
export interface PublishDeps {
  enqueue?: (jobId: string, runAt: Date) => Promise<void>;
  now?: () => Date;
}
export type RunOutcome =
  | { outcome: "published" }
  | { outcome: "failed"; reasons: string[] }
  | { outcome: "skipped"; status: Job["status"] };

const clean = (s: string | undefined, max: number) => s?.trim().slice(0, max) || null;
/** A field left out keeps the saved value; an empty string clears it. */
const keepOr = (input: string | undefined, saved: string | null, max: number) => (input === undefined ? saved : clean(input, max));

/** The publish gate on the article's real, current state: the guardrails run again at the moment of publishing. */
export async function evaluatePublishGate(article: Article): Promise<GateResult> {
  if (article.blocks.length === 0) return { ok: false, reasons: ["There is no draft yet."] };
  const all = article.topicId ? await loadTopicClaims(article.topicId) : [];
  const analysis = analyzeDraft(article.blocks, new Map(all.map((c) => [c.key, c])));
  return canPublish(gateInput(article, analysis));
}

/**
 * Publishes an approved article now, or schedules it. The gate runs when you ask and again when the job runs.
 * Publishing now runs the job in-process; a schedule is queued for the worker (`npm run worker`).
 */
export async function publishArticle(articleId: string, input: PublishInput = {}, deps: PublishDeps = {}) {
  const { enqueue = enqueuePublish, now = () => new Date() } = deps;
  const article = await getArticle(articleId);
  const gate = await evaluatePublishGate(article);
  if (!gate.ok) throw new PublishBlockedError(gate.reasons);

  const waiting = await db
    .select({ id: publishingJobs.id })
    .from(publishingJobs)
    .where(and(eq(publishingJobs.articleId, articleId), inArray(publishingJobs.status, ["pending", "retrying"])))
    .limit(1);
  if (waiting.length > 0) throw new EditError("A publishing job is already waiting for this article. Cancel it first.");

  const start = now();
  let runAt = start;
  if (input.scheduledAt) {
    const delta = input.scheduledAt.getTime() - start.getTime();
    if (Number.isNaN(delta)) throw new EditError("That date and time isn't valid.");
    if (delta < -PAST_TOLERANCE_MS) throw new EditError("Pick a time in the future, or leave it empty to publish now.");
    if (delta > MAX_AHEAD_MS) throw new EditError("Schedule within the next year.");
    if (delta > IMMEDIATE_MS) runAt = input.scheduledAt;
  }

  const doc = parseBody(article.body);
  const [job] = await db.transaction(async (tx) => {
    await tx
      .update(articles)
      .set({
        author: keepOr(input.author, article.author, 120),
        aiDisclosure: keepOr(input.aiDisclosure, article.aiDisclosure, 500),
        seoDescription: keepOr(input.seoDescription, article.seoDescription, 300),
        summary: article.summary || excerptFrom(doc),
        updatedAt: new Date(),
      })
      .where(eq(articles.id, articleId));
    return tx.insert(publishingJobs).values({ articleId, targetChannel: SITE_CHANNEL, scheduledTime: runAt, status: "pending" }).returning();
  });

  if (runAt.getTime() - start.getTime() <= IMMEDIATE_MS) {
    const result = await runPublishingJob(job.id, { final: true });
    return { job: await getJob(job.id), scheduled: false, result };
  }
  try {
    await enqueue(job.id, runAt);
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    await db.update(publishingJobs).set({ status: "failed", errorLog: `Couldn't schedule: ${message}`, attemptedAt: new Date() }).where(eq(publishingJobs.id, job.id));
    throw new EditError("Couldn't schedule the job. Is the database reachable? Nothing was scheduled.");
  }
  return { job, scheduled: true, result: null };
}

async function getJob(jobId: string): Promise<Job> {
  const [job] = await db.select().from(publishingJobs).where(eq(publishingJobs.id, jobId)).limit(1);
  if (!job) throw new PublishJobNotFoundError();
  return job;
}

/**
 * Runs one publishing job. Safe to call twice: jobs that aren't waiting are skipped.
 * - Guardrails fail (an article that changed, a source disputed since approval): the job fails for good, with the reasons.
 * - Unexpected error: with `final` the job fails; otherwise it is marked "retrying" and the error is rethrown so the queue retries.
 */
export async function runPublishingJob(jobId: string, opts: { final?: boolean } = {}): Promise<RunOutcome> {
  const job = await getJob(jobId);
  if (job.status !== "pending" && job.status !== "retrying") return { outcome: "skipped", status: job.status };
  const attempts = job.attempts + 1;
  const at = new Date();
  try {
    const article = await getArticle(job.articleId);
    const gate = await evaluatePublishGate(article);
    if (!gate.ok) {
      await db.update(publishingJobs).set({ status: "failed", attempts, attemptedAt: at, errorLog: gate.reasons.join(" ") }).where(eq(publishingJobs.id, jobId));
      return { outcome: "failed", reasons: gate.reasons };
    }
    await db.transaction(async (tx) => {
      await tx.update(articles).set({ status: "published", publishedAt: at, updatedAt: at }).where(eq(articles.id, article.id));
      await tx.insert(articleRevisions).values({ articleId: article.id, bodySnapshot: article.body, editor: "human", diffSummary: "Published to the site." });
      await tx.update(publishingJobs).set({ status: "success", attempts, attemptedAt: at, errorLog: null }).where(eq(publishingJobs.id, jobId));
    });
    return { outcome: "published" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error(`[publish] job ${jobId} attempt ${attempts} failed:`, err);
    await db
      .update(publishingJobs)
      .set({ status: opts.final ? "failed" : "retrying", attempts, attemptedAt: at, errorLog: message.slice(0, 500) })
      .where(eq(publishingJobs.id, jobId));
    if (opts.final) return { outcome: "failed", reasons: [message] };
    throw err;
  }
}

/** Cancels a job that hasn't run yet. (If it is still in the queue it simply does nothing when it fires.) */
export async function cancelJob(jobId: string): Promise<void> {
  const job = await getJob(jobId);
  if (job.status !== "pending" && job.status !== "retrying") throw new EditError("Only a job that is still waiting can be cancelled.");
  await db.update(publishingJobs).set({ status: "cancelled", errorLog: "Cancelled by the editor." }).where(eq(publishingJobs.id, jobId));
}

/** Tries a failed job again right now. The guardrails run again. */
export async function retryJob(jobId: string) {
  const job = await getJob(jobId);
  if (job.status !== "failed") throw new EditError("Only a failed job can be retried.");
  const article = await getArticle(job.articleId);
  const gate = await evaluatePublishGate(article);
  if (!gate.ok) throw new PublishBlockedError(gate.reasons);
  await db.update(publishingJobs).set({ status: "pending", scheduledTime: new Date(), errorLog: null }).where(eq(publishingJobs.id, jobId));
  return runPublishingJob(jobId, { final: true });
}

export async function listJobs(opts: { articleId?: string; limit?: number } = {}) {
  const query = db
    .select({ job: publishingJobs, title: articles.title, slug: articles.slug })
    .from(publishingJobs)
    .innerJoin(articles, eq(articles.id, publishingJobs.articleId))
    .orderBy(desc(publishingJobs.scheduledTime))
    .limit(opts.limit ?? 50);
  return opts.articleId ? query.where(eq(publishingJobs.articleId, opts.articleId)) : query;
}

export const isOverdue = (job: Job, now = Date.now()) =>
  (job.status === "pending" || job.status === "retrying") && job.scheduledTime.getTime() < now - OVERDUE_MS;

/** Published articles for the public site, newest first. Only text meant for readers is selected. */
export async function listPublished() {
  return db
    .select({
      slug: articles.slug, title: articles.title, summary: articles.summary, author: articles.author, publishedAt: articles.publishedAt,
    })
    .from(articles)
    .where(eq(articles.status, "published"))
    .orderBy(desc(articles.publishedAt));
}

export async function getPublishedBySlug(slug: string): Promise<{ article: Article; doc: PublishedDoc } | null> {
  const [article] = await db.select().from(articles).where(and(eq(articles.slug, slug), eq(articles.status, "published"))).limit(1);
  return article ? { article, doc: parseBody(article.body) } : null;
}
