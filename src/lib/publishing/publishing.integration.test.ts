import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DraftSectionData } from "../db/schema";

// Needs a real Postgres with migrations applied: DATABASE_URL=... npm test
const run = process.env.DATABASE_URL ? describe : describe.skip;

run("publishing (integration)", () => {
  let svc: typeof import("../articles/service");
  let rev: typeof import("../articles/review");
  let pub: typeof import("./service");
  let errs: typeof import("./errors");
  let schema: typeof import("../db/schema");
  let dbMod: typeof import("../db/client");
  let eq: typeof import("drizzle-orm").eq;
  let topicId = "";
  let sourceId = "";
  let keys: string[] = [];
  const noQueue = { enqueue: async () => {} };

  /** An article that has been through review and approval. */
  async function approvedArticle(title: string, sections?: DraftSectionData[]) {
    const a = await svc.createArticle(topicId, title);
    const draft: DraftSectionData[] = sections ?? [
      { heading: "What shipped", blocks: [
        { kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [keys[0]] },
        { kind: "own", text: "We hit this in production.", cites: [] },
      ] },
    ];
    await svc.persistDraft(a, title, draft, "ai:test", await svc.loadTopicClaims(topicId));
    await rev.submitForReview(a.id);
    await rev.approveArticle(a.id);
    return a.id;
  }

  beforeAll(async () => {
    svc = await import("../articles/service");
    rev = await import("../articles/review");
    pub = await import("./service");
    errs = await import("./errors");
    schema = await import("../db/schema");
    dbMod = await import("../db/client");
    ({ eq } = await import("drizzle-orm"));
    const [t] = await dbMod.db.insert(schema.topics).values({ title: "Publishing topic", pillar: "design_engineering" }).returning();
    topicId = t.id;
    const [s] = await dbMod.db
      .insert(schema.sources)
      .values({ topicId, url: "https://example.com/pub", title: "Release notes", publisher: "Example", verificationStatus: "verified", extractedClaims: [{ claim: "Version 4.2 shipped on March 3, 2025." }] })
      .returning();
    sourceId = s.id;
    keys = (await svc.loadTopicClaims(topicId)).map((c) => c.key);
  });

  afterAll(async () => {
    await dbMod.db.delete(schema.articles).where(eq(schema.articles.topicId, topicId)); // jobs and revisions cascade
    await dbMod.db.delete(schema.sources).where(eq(schema.sources.topicId, topicId));
    await dbMod.db.delete(schema.topics).where(eq(schema.topics.id, topicId));
    await dbMod.pool.end();
  });

  it("publishes an approved article now: status, log, summary, disclosure, and a public page record", async () => {
    const id = await approvedArticle("Publish now");
    const out = await pub.publishArticle(id, { author: "  Muhammad  ", aiDisclosure: pub.DEFAULT_AI_DISCLOSURE, seoDescription: "" }, noQueue);
    expect(out.scheduled).toBe(false);
    expect(out.result).toEqual({ outcome: "published" });
    expect(out.job).toMatchObject({ status: "success", attempts: 1, targetChannel: "site", errorLog: null });

    const a = await svc.getArticle(id);
    expect(a).toMatchObject({ status: "published", author: "Muhammad", seoDescription: null });
    expect(a.publishedAt).toBeInstanceOf(Date);
    expect(a.summary).toBe("Version 4.2 shipped on March 3, 2025.");
    expect(a.aiDisclosure).toBe(pub.DEFAULT_AI_DISCLOSURE);

    const live = await pub.getPublishedBySlug(a.slug);
    expect(live?.doc.sources[0]).toMatchObject({ n: 1, url: "https://example.com/pub" });
    expect((await pub.listPublished()).map((p) => p.slug)).toContain(a.slug);
    const log = await dbMod.db.select().from(schema.articleRevisions).where(eq(schema.articleRevisions.articleId, id));
    expect(log.map((r) => r.diffSummary)).toContain("Published to the site.");

    // unpublishing takes the page down
    await rev.requestChanges(id);
    expect(await pub.getPublishedBySlug(a.slug)).toBeNull();
    expect((await pub.listPublished()).map((p) => p.slug)).not.toContain(a.slug);
  });

  it("keeps saved author, disclosure and description when re-publishing without them; an empty value clears one", async () => {
    const id = await approvedArticle("Keep metadata");
    await pub.publishArticle(id, { author: "Muhammad", aiDisclosure: "AI helped.", seoDescription: "A description." }, noQueue);
    await rev.requestChanges(id);
    await rev.submitForReview(id);
    await rev.approveArticle(id);

    await pub.publishArticle(id, {}, noQueue);
    expect(await svc.getArticle(id)).toMatchObject({ author: "Muhammad", aiDisclosure: "AI helped.", seoDescription: "A description." });

    await rev.requestChanges(id);
    await rev.submitForReview(id);
    await rev.approveArticle(id);
    await pub.publishArticle(id, { aiDisclosure: "   " }, noQueue);
    expect(await svc.getArticle(id)).toMatchObject({ author: "Muhammad", aiDisclosure: null, seoDescription: "A description." });
    await rev.requestChanges(id);
  });

  it("refuses articles that aren't approved, listing the reasons, and creates no job", async () => {
    const draft = await svc.createArticle(topicId, "Not approved");
    await svc.persistDraft(draft, "Not approved", [{ heading: "H", blocks: [{ kind: "voice", text: "Hello.", cites: [] }] }], "ai:test", await svc.loadTopicClaims(topicId));
    const err = await pub.publishArticle(draft.id, {}, noQueue).catch((e) => e);
    expect(err).toBeInstanceOf(errs.PublishBlockedError);
    expect(err.message).toMatch(/Only approved articles can be published/);
    expect(await pub.listJobs({ articleId: draft.id })).toHaveLength(0);
  });

  it("re-checks the guardrails when the job runs: a source disputed after scheduling stops the publish", async () => {
    const id = await approvedArticle("Scheduled then disputed");
    const queued: [string, Date][] = [];
    const when = new Date(Date.now() + 3600_000);
    const out = await pub.publishArticle(id, { scheduledAt: when }, { enqueue: async (j, d) => void queued.push([j, d]) });
    expect(out.scheduled).toBe(true);
    expect(out.job.status).toBe("pending");
    expect(queued).toEqual([[out.job.id, when]]);
    expect((await svc.getArticle(id)).status).toBe("approved"); // nothing published yet

    await dbMod.db.update(schema.sources).set({ verificationStatus: "disputed" }).where(eq(schema.sources.id, sourceId));
    const result = await pub.runPublishingJob(out.job.id);
    expect(result.outcome).toBe("failed");
    const [job] = (await pub.listJobs({ articleId: id })).map((r) => r.job);
    expect(job.status).toBe("failed");
    expect(job.errorLog).toMatch(/aren't backed by a usable source/);
    expect((await svc.getArticle(id)).status).toBe("approved");

    // retry stays blocked until the source is fixed, then goes through
    await expect(pub.retryJob(job.id)).rejects.toBeInstanceOf(errs.PublishBlockedError);
    await dbMod.db.update(schema.sources).set({ verificationStatus: "verified" }).where(eq(schema.sources.id, sourceId));
    expect(await pub.retryJob(job.id)).toEqual({ outcome: "published" });
    expect((await svc.getArticle(id)).status).toBe("published");
    await rev.requestChanges(id);
  });

  it("validates schedules and allows only one waiting job per article", async () => {
    const id = await approvedArticle("Schedule rules");
    await expect(pub.publishArticle(id, { scheduledAt: new Date(Date.now() - 3600_000) }, noQueue)).rejects.toThrow(/future/);
    await expect(pub.publishArticle(id, { scheduledAt: new Date(Date.now() + 2 * 365 * 24 * 3600_000) }, noQueue)).rejects.toThrow(/next year/);
    await expect(pub.publishArticle(id, { scheduledAt: new Date("nope") }, noQueue)).rejects.toThrow(/isn't valid/);

    const first = await pub.publishArticle(id, { scheduledAt: new Date(Date.now() + 3600_000) }, noQueue);
    await expect(pub.publishArticle(id, {}, noQueue)).rejects.toThrow(/already waiting/);

    await pub.cancelJob(first.job.id);
    expect((await pub.listJobs({ articleId: id }))[0].job).toMatchObject({ status: "cancelled", errorLog: "Cancelled by the editor." });
    expect(await pub.runPublishingJob(first.job.id)).toEqual({ outcome: "skipped", status: "cancelled" }); // fires later, does nothing
    await expect(pub.cancelJob(first.job.id)).rejects.toThrow(/still waiting/);
    expect((await svc.getArticle(id)).status).toBe("approved");
  });

  it("treats a past time within a minute as now, and reports a failed enqueue without leaving a pending job", async () => {
    const id = await approvedArticle("Tolerance and queue failure");
    const slightlyPast = await pub.publishArticle(id, { scheduledAt: new Date(Date.now() - 20_000) }, noQueue);
    expect(slightlyPast.scheduled).toBe(false);
    expect(slightlyPast.job.status).toBe("success");
    await rev.requestChanges(id);
    await rev.submitForReview(id);
    await rev.approveArticle(id);

    const failing = { enqueue: async () => { throw new Error("connection refused"); } };
    await expect(pub.publishArticle(id, { scheduledAt: new Date(Date.now() + 3600_000) }, failing)).rejects.toThrow(/Couldn't schedule/);
    const jobs = await pub.listJobs({ articleId: id });
    expect(jobs[0].job).toMatchObject({ status: "failed" });
    expect(jobs[0].job.errorLog).toMatch(/connection refused/);
    await expect(pub.publishArticle(id, {}, noQueue)).resolves.toBeTruthy(); // not blocked by the failed job
  });

  it("marks a job 'retrying' on a temporary error and rethrows, then succeeds on the retry; the last attempt fails for good", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = await approvedArticle("Retry me");
    const job = await dbMod.db.insert(schema.publishingJobs).values({ articleId: id, targetChannel: "site", scheduledTime: new Date(), status: "pending" }).returning().then((r) => r[0]);

    const spy = vi.spyOn(dbMod.db, "transaction").mockRejectedValueOnce(new Error("connection reset"));
    await expect(pub.runPublishingJob(job.id, { final: false })).rejects.toThrow("connection reset");
    spy.mockRestore();
    let [row] = (await pub.listJobs({ articleId: id })).map((r) => r.job);
    expect(row).toMatchObject({ status: "retrying", attempts: 1, errorLog: "connection reset" });
    expect((await svc.getArticle(id)).status).toBe("approved");

    expect(await pub.runPublishingJob(job.id, { final: false })).toEqual({ outcome: "published" });
    [row] = (await pub.listJobs({ articleId: id })).map((r) => r.job);
    expect(row).toMatchObject({ status: "success", attempts: 2, errorLog: null });
    await rev.requestChanges(id);

    // on the last attempt a temporary error fails the job instead of retrying again
    await rev.submitForReview(id);
    await rev.approveArticle(id);
    const last = await dbMod.db.insert(schema.publishingJobs).values({ articleId: id, targetChannel: "site", scheduledTime: new Date(), status: "retrying", attempts: 2 }).returning().then((r) => r[0]);
    vi.spyOn(dbMod.db, "transaction").mockRejectedValueOnce(new Error("still down"));
    expect(await pub.runPublishingJob(last.id, { final: true })).toEqual({ outcome: "failed", reasons: ["still down"] });
    vi.restoreAllMocks();
  });

  it("flags jobs that are overdue (the worker probably isn't running)", () => {
    const base = { id: "x", articleId: "a", targetChannel: "site", attempts: 0, errorLog: null, attemptedAt: null } as const;
    const now = Date.now();
    expect(pub.isOverdue({ ...base, status: "pending", scheduledTime: new Date(now - 5 * 60_000) }, now)).toBe(true);
    expect(pub.isOverdue({ ...base, status: "pending", scheduledTime: new Date(now + 5 * 60_000) }, now)).toBe(false);
    expect(pub.isOverdue({ ...base, status: "success", scheduledTime: new Date(now - 5 * 60_000) }, now)).toBe(false);
  });
});
