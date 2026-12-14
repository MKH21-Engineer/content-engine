import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DraftSectionData } from "@/lib/db/schema";

const { Redirect, enqueue } = vi.hoisted(() => ({ Redirect: class extends Error {}, enqueue: vi.fn(async () => {}) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/lib/jobs/boss", () => ({ enqueuePublish: enqueue }));

// Needs a real Postgres with migrations applied: DATABASE_URL=... npm test
const run = process.env.DATABASE_URL ? describe : describe.skip;

run("publish actions (form wiring)", () => {
  let A: typeof import("./publish-actions");
  let svc: typeof import("@/lib/articles/service");
  let rev: typeof import("@/lib/articles/review");
  let pub: typeof import("@/lib/publishing/service");
  let schema: typeof import("@/lib/db/schema");
  let dbMod: typeof import("@/lib/db/client");
  let eq: typeof import("drizzle-orm").eq;
  let topicId = "";
  let sourceId = "";
  let keys: string[] = [];

  async function call(action: (fd: FormData) => Promise<void>, fields: Record<string, string>): Promise<URL> {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    try {
      await action(fd);
    } catch (err) {
      if (err instanceof Redirect) return new URL(err.message, "http://localhost");
      throw err;
    }
    throw new Error("expected a redirect");
  }

  async function approvedArticle(title: string) {
    const a = await svc.createArticle(topicId, title);
    const draft: DraftSectionData[] = [{ heading: "H", blocks: [{ kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [keys[0]] }] }];
    await svc.persistDraft(a, title, draft, "ai:test", await svc.loadTopicClaims(topicId));
    await rev.submitForReview(a.id);
    await rev.approveArticle(a.id);
    return a.id;
  }
  const form = async (id: string, extra: Record<string, string> = {}) => ({ articleId: id, v: (await svc.getArticle(id)).updatedAt.toISOString(), ...extra });

  beforeAll(async () => {
    A = await import("./publish-actions");
    svc = await import("@/lib/articles/service");
    rev = await import("@/lib/articles/review");
    pub = await import("@/lib/publishing/service");
    schema = await import("@/lib/db/schema");
    dbMod = await import("@/lib/db/client");
    ({ eq } = await import("drizzle-orm"));
    const [t] = await dbMod.db.insert(schema.topics).values({ title: "Publish wiring topic", pillar: "design_engineering" }).returning();
    topicId = t.id;
    const [s] = await dbMod.db.insert(schema.sources).values({ topicId, url: "https://example.com/pw", title: "Wiring", verificationStatus: "verified", extractedClaims: [{ claim: "Version 4.2 shipped on March 3, 2025." }] }).returning();
    sourceId = s.id;
    keys = (await svc.loadTopicClaims(topicId)).map((c) => c.key);
  });

  afterAll(async () => {
    await dbMod.db.delete(schema.articles).where(eq(schema.articles.topicId, topicId));
    await dbMod.db.delete(schema.sources).where(eq(schema.sources.topicId, topicId));
    await dbMod.db.delete(schema.topics).where(eq(schema.topics.id, topicId));
    await dbMod.pool.end();
  });

  it("publishes now from the form, saving author, disclosure and search description", async () => {
    const id = await approvedArticle("Wiring publish now");
    const url = await call(A.publishAction, await form(id, { mode: "now", author: "Muhammad", aiDisclosure: "AI helped.", seoDescription: "A short description.", scheduledAt: "" }));
    expect(url.pathname).toBe(`/admin/articles/${id}`);
    expect(url.hash).toBe("#publish");
    expect(url.searchParams.get("done")).toBe("Published. It's live on the site.");
    const a = await svc.getArticle(id);
    expect(a).toMatchObject({ status: "published", author: "Muhammad", aiDisclosure: "AI helped.", seoDescription: "A short description." });
    await rev.requestChanges(id);
  });

  it("schedules from the form, queues the job, and cancels it from the Publishing page", async () => {
    const id = await approvedArticle("Wiring schedule");
    const noTime = await call(A.publishAction, await form(id, { mode: "schedule", scheduledAt: "" }));
    expect(noTime.searchParams.get("notice")).toMatch(/Pick a date and time/);
    expect(enqueue).not.toHaveBeenCalled();

    const when = new Date(Date.now() + 2 * 3600_000);
    const local = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}T${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
    const url = await call(A.publishAction, await form(id, { mode: "schedule", scheduledAt: local, author: "", aiDisclosure: "" }));
    expect(url.searchParams.get("done")).toMatch(/^Scheduled for \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\. Scheduled jobs run only while "npm run worker"/);
    expect(enqueue).toHaveBeenCalledTimes(1);
    const [row] = await pub.listJobs({ articleId: id });
    expect(row.job.status).toBe("pending");
    expect((await svc.getArticle(id)).aiDisclosure).toBeNull(); // empty means none

    const cancelled = await call(A.cancelJobAction, { jobId: row.job.id, returnTo: "/admin/publishing" });
    expect(cancelled.pathname).toBe("/admin/publishing");
    expect(cancelled.searchParams.get("done")).toMatch(/^Cancelled/);
    expect((await pub.listJobs({ articleId: id }))[0].job.status).toBe("cancelled");

    // a hostile returnTo falls back to the Publishing page
    const again = await call(A.cancelJobAction, { jobId: row.job.id, returnTo: "https://evil.example/phish" });
    expect(again.pathname).toBe("/admin/publishing");
    expect(again.searchParams.get("notice")).toMatch(/still waiting/);
  });

  it("explains why publishing is blocked, and retries a failed job once the problem is fixed", async () => {
    const id = await approvedArticle("Wiring blocked");
    await dbMod.db.update(schema.sources).set({ verificationStatus: "disputed" }).where(eq(schema.sources.id, sourceId));
    const blocked = await call(A.publishAction, await form(id, { mode: "now" }));
    expect(blocked.searchParams.get("notice")).toMatch(/Can't publish yet/);
    expect((await pub.listJobs({ articleId: id })).length).toBe(0);

    // a job that failed at run time can be retried from the log
    await dbMod.db.update(schema.sources).set({ verificationStatus: "verified" }).where(eq(schema.sources.id, sourceId));
    const job = (await dbMod.db.insert(schema.publishingJobs).values({ articleId: id, targetChannel: "site", scheduledTime: new Date(), status: "failed", errorLog: "earlier failure" }).returning())[0];
    await dbMod.db.update(schema.sources).set({ verificationStatus: "disputed" }).where(eq(schema.sources.id, sourceId));
    const stillBlocked = await call(A.retryJobAction, { jobId: job.id, returnTo: `/admin/articles/${id}` });
    expect(stillBlocked.pathname).toBe(`/admin/articles/${id}`);
    expect(stillBlocked.searchParams.get("notice")).toMatch(/Can't publish yet/);

    await dbMod.db.update(schema.sources).set({ verificationStatus: "verified" }).where(eq(schema.sources.id, sourceId));
    const ok = await call(A.retryJobAction, { jobId: job.id, returnTo: `/admin/articles/${id}` });
    expect(ok.searchParams.get("done")).toMatch(/^Published/);
    expect((await svc.getArticle(id)).status).toBe("published");
    await rev.requestChanges(id);
  });

  it("sends bad ids to safe places", async () => {
    expect((await call(A.publishAction, { articleId: "nope", v: "x" })).pathname).toBe("/admin/articles");
    const bad = await call(A.retryJobAction, { jobId: "nope", returnTo: "/admin/publishing" });
    expect(bad.searchParams.get("notice")).toMatch(/doesn't exist/);
  });
});
