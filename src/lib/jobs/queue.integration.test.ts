import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Needs a real Postgres with migrations applied: DATABASE_URL=... npm test
const run = process.env.DATABASE_URL ? describe : describe.skip;

run("pg-boss queue (integration)", () => {
  let svc: typeof import("../articles/service");
  let rev: typeof import("../articles/review");
  let pub: typeof import("../publishing/service");
  let boss: typeof import("./boss");
  let handlers: typeof import("./handlers");
  let schema: typeof import("../db/schema");
  let dbMod: typeof import("../db/client");
  let eq: typeof import("drizzle-orm").eq;
  let topicId = "";

  beforeAll(async () => {
    svc = await import("../articles/service");
    rev = await import("../articles/review");
    pub = await import("../publishing/service");
    boss = await import("./boss");
    handlers = await import("./handlers");
    schema = await import("../db/schema");
    dbMod = await import("../db/client");
    ({ eq } = await import("drizzle-orm"));
    const [t] = await dbMod.db.insert(schema.topics).values({ title: "Queue topic", pillar: "design_engineering" }).returning();
    topicId = t.id;
    await dbMod.db.insert(schema.sources).values({ topicId, url: "https://example.com/queue", title: "Queue source", verificationStatus: "verified", extractedClaims: [{ claim: "Version 4.2 shipped on March 3, 2025." }] });
  });

  afterAll(async () => {
    await boss.stopBoss();
    await dbMod.db.delete(schema.articles).where(eq(schema.articles.topicId, topicId));
    await dbMod.db.delete(schema.sources).where(eq(schema.sources.topicId, topicId));
    await dbMod.db.delete(schema.topics).where(eq(schema.topics.id, topicId));
    await dbMod.pool.end();
  });

  it("publishes a scheduled article through the real queue when its time arrives", async () => {
    const claims = await svc.loadTopicClaims(topicId);
    const a = await svc.createArticle(topicId, "Queued publish");
    await svc.persistDraft(a, "Queued publish", [{ heading: "H", blocks: [{ kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [claims[0].key] }] }], "ai:test", claims);
    await rev.submitForReview(a.id);
    await rev.approveArticle(a.id);

    const worker = await boss.getBoss({ worker: true });
    await handlers.registerWorkers(worker, { pollingIntervalSeconds: 1 });

    const startedAt = Date.now();
    const out = await pub.publishArticle(a.id, { scheduledAt: new Date(Date.now() + 7000) }); // uses the real enqueue (under 5 s counts as "now")
    expect(out.scheduled).toBe(true);
    expect((await svc.getArticle(a.id)).status).toBe("approved"); // not before its time

    let status = "approved";
    for (let i = 0; i < 60 && status !== "published"; i++) {
      await new Promise((r) => setTimeout(r, 500));
      status = (await svc.getArticle(a.id)).status;
    }
    expect(status).toBe("published");
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(6000); // it waited for the scheduled time
    const [row] = await pub.listJobs({ articleId: a.id });
    expect(row.job).toMatchObject({ status: "success", attempts: 1 });
  }, 60_000);
});
