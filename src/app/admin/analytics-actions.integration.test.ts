import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// Keep the real settings reader; replace the network client with one that answers instantly.
vi.mock("@/lib/analytics/umami", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/analytics/umami")>();
  return {
    ...real,
    UmamiClient: class {
      async stats(_range: unknown, path?: string) {
        return path ? { pageviews: 10 + path.length, visitors: 5, visits: 6, bounces: 1, totalTime: 60 } : { pageviews: 100_000, visitors: 1, visits: 1, bounces: 0, totalTime: 0 };
      }
    },
  };
});

// Needs a real Postgres with migrations applied: DATABASE_URL=... npm test
const run = process.env.DATABASE_URL ? describe : describe.skip;

run("sync analytics action (form wiring)", () => {
  let A: typeof import("./analytics-actions");
  let schema: typeof import("@/lib/db/schema");
  let dbMod: typeof import("@/lib/db/client");
  let eq: typeof import("drizzle-orm").eq;
  let topicId = "";
  let articleId = "";
  const saved = { key: process.env.UMAMI_API_KEY, id: process.env.UMAMI_WEBSITE_ID };

  beforeAll(async () => {
    A = await import("./analytics-actions");
    schema = await import("@/lib/db/schema");
    dbMod = await import("@/lib/db/client");
    ({ eq } = await import("drizzle-orm"));
    const [t] = await dbMod.db.insert(schema.topics).values({ title: "Analytics action topic", pillar: "case_study" }).returning();
    topicId = t.id;
    const [a] = await dbMod.db.insert(schema.articles).values({ topicId, title: "Analytics action article", slug: `analytics-action-${Date.now()}`, status: "published", publishedAt: new Date() }).returning();
    articleId = a.id;
  });

  afterAll(async () => {
    process.env.UMAMI_API_KEY = saved.key;
    process.env.UMAMI_WEBSITE_ID = saved.id;
    if (saved.key === undefined) delete process.env.UMAMI_API_KEY;
    if (saved.id === undefined) delete process.env.UMAMI_WEBSITE_ID;
    await dbMod.db.delete(schema.articles).where(eq(schema.articles.topicId, topicId));
    await dbMod.db.delete(schema.topics).where(eq(schema.topics.id, topicId));
    await dbMod.pool.end();
  });

  it("explains how to set up analytics when the settings are missing", async () => {
    for (const k of ["UMAMI_API_KEY", "UMAMI_WEBSITE_ID", "UMAMI_USERNAME", "UMAMI_PASSWORD"]) delete process.env[k];
    const out = await A.syncAnalyticsAction(null, new FormData());
    expect(out).toMatchObject({ ok: false });
    expect(out?.message).toMatch(/Analytics isn't set up\. Add UMAMI_WEBSITE_ID/);
  });

  it("syncs and reports what it updated", async () => {
    process.env.UMAMI_API_KEY = "test-key";
    process.env.UMAMI_WEBSITE_ID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
    const out = await A.syncAnalyticsAction(null, new FormData());
    expect(out?.ok).toBe(true);
    expect(out?.message).toMatch(/^Updated \d+ articles?\.$/);
    const rows = await dbMod.db.select().from(schema.analyticsSnapshots).where(eq(schema.analyticsSnapshots.articleId, articleId));
    expect(rows.map((r) => r.period).sort()).toEqual(["30d", "7d"]);
    expect(rows[0].pageviews).toBeGreaterThan(10);
  });
});
