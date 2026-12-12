import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Needs a real Postgres with migrations applied: DATABASE_URL=... npm test
const run = process.env.DATABASE_URL ? describe : describe.skip;

type Mod = typeof import("./service");
type Schema = typeof import("../db/schema");

run("article service (integration)", () => {
  let svc: Mod;
  let schema: Schema;
  let dbMod: typeof import("../db/client");
  let eq: typeof import("drizzle-orm").eq;
  let topicId: string;
  let emptyTopicId: string;
  let claimKeys: string[] = [];

  // A fake AI that reads claim keys out of the prompt, and misbehaves on purpose in the draft.
  const keysIn = (prompt: string) => [...prompt.matchAll(/^\[([0-9a-f]{8})\]/gm)].map((m) => m[1]);
  const fakeGenerator = (calls: string[] = []) => ({
    name: "openai-compatible" as const,
    async generate(req: { system: string; user: string; schema: { parse: (v: unknown) => unknown } }) {
      const keys = keysIn(req.user);
      const isDraft = req.system.includes("drafting an article");
      calls.push(isDraft ? "draft" : "outline");
      const raw = isDraft
        ? {
            title: "Easing that survives handoff",
            sections: [
              {
                heading: "What shipped",
                blocks: [
                  { kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [keys[0]] },
                  { kind: "fact", text: "The renderer is 40% faster.", cites: [keys[1], "invented1"] }, // invented statistic + invented key
                  { kind: "fact", text: "Designers prefer ease-out.", cites: [] }, // no citation
                  { kind: "voice", text: "Now for the practical part.", cites: [] },
                  { kind: "experience", text: "Describe a handoff that went wrong.", cites: [] },
                ],
              },
            ],
          }
        : {
            title: "Easing that survives handoff",
            angle: "A practical guide",
            sections: [{ heading: "What shipped", purpose: "Facts", claimKeys: [keys[0], "invented1"], experiencePrompt: "Your handoff story?" }],
          };
      return { data: req.schema.parse(raw) as never, model: "fake-model-1" };
    },
  });

  beforeAll(async () => {
    svc = await import("./service");
    schema = await import("../db/schema");
    dbMod = await import("../db/client");
    ({ eq } = await import("drizzle-orm"));
    const { db } = dbMod;
    const [t] = await db.insert(schema.topics).values({ title: "Renderer handoff", pillar: "design_engineering" }).returning();
    const [e] = await db.insert(schema.topics).values({ title: "Empty topic", pillar: "design_engineering" }).returning();
    topicId = t.id;
    emptyTopicId = e.id;
    await db.insert(schema.sources).values([
      {
        topicId, url: "https://example.com/a", title: "Release notes", publisher: "Example", verificationStatus: "verified",
        extractedClaims: [{ claim: "Version 4.2 shipped on March 3, 2025." }, { claim: "The renderer is up to 3x faster." }],
      },
      { topicId, url: "https://example.com/b", title: "Old post", verificationStatus: "outdated", extractedClaims: [{ claim: "An outdated claim." }] },
    ]);
    claimKeys = (await svc.loadTopicClaims(topicId)).map((c) => c.key);
  });

  afterAll(async () => {
    const { db, pool } = dbMod;
    await db.delete(schema.articles).where(eq(schema.articles.topicId, topicId)); // articles and sources outlive their topic,
    await db.delete(schema.sources).where(eq(schema.sources.topicId, topicId)); // so clean them up explicitly
    await db.delete(schema.topics).where(eq(schema.topics.id, topicId));
    await db.delete(schema.topics).where(eq(schema.topics.id, emptyTopicId));
    await pool.end();
  });

  it("creates articles with unique slugs", async () => {
    const a = await svc.createArticle(topicId);
    const b = await svc.createArticle(topicId);
    expect(a.slug).toBe("renderer-handoff");
    expect(b.slug).toBe("renderer-handoff-2");
    expect(a.status).toBe("draft");
    await dbMod.db.delete(schema.articles).where(eq(schema.articles.id, a.id));
    await dbMod.db.delete(schema.articles).where(eq(schema.articles.id, b.id));
  });

  it("refuses to generate without claims or without an outline", async () => {
    const empty = await svc.createArticle(emptyTopicId);
    await expect(svc.generateOutline(empty.id, { generator: fakeGenerator() })).rejects.toThrow(/no usable claims/);
    const a = await svc.createArticle(topicId, "Needs an outline");
    await expect(svc.generateDraft(a.id, { generator: fakeGenerator() })).rejects.toThrow(/outline first/);
  });

  it("writes an outline, then a draft with every guardrail applied", async () => {
    const calls: string[] = [];
    const gen = fakeGenerator(calls);
    const article = await svc.createArticle(topicId, "Guarded draft");

    const o = await svc.generateOutline(article.id, { generator: gen });
    expect(o.outline.sections[0].claimKeys).toHaveLength(1); // invented key removed
    expect(o.notes.join(" ")).toMatch(/didn't match/);
    expect(o.model).toBe("fake-model-1");

    const d = await svc.generateDraft(article.id, { generator: gen });
    expect(calls).toEqual(["outline", "draft"]);
    expect(d.analysis.flaggedBlocks).toBe(2); // invented 40% + uncited fact
    expect(d.analysis.openPlaceholders).toBe(1);
    expect(d.analysis.unverifiedSources).toHaveLength(0);

    const saved = await svc.getArticle(article.id);
    expect(saved.factualUncertaintyFlag).toBe(true);
    expect(saved.blocks[0].blocks[1].cites).toEqual([claimKeys[1]]); // invented key stripped
    expect(saved.body).toContain("Version 4.2 shipped on March 3, 2025.[^1]");
    expect(saved.body).toContain("> **Your turn:** Describe a handoff that went wrong.");
    expect(saved.body).toContain("[^1]: Release notes (Example). https://example.com/a");

    const { db } = dbMod;
    const trail = await db.select().from(schema.articleSources).where(eq(schema.articleSources.articleId, article.id));
    expect(trail.map((t) => t.claimText).sort()).toEqual(["The renderer is up to 3x faster.", "Version 4.2 shipped on March 3, 2025."]);
    const revisions = await db.select().from(schema.articleRevisions).where(eq(schema.articleRevisions.articleId, article.id));
    expect(revisions).toHaveLength(1);
    expect(revisions[0].editor).toBe("ai:fake-model-1");

    // Regenerating replaces the draft and trail but keeps history.
    await svc.generateDraft(article.id, { generator: gen });
    const after = await db.select().from(schema.articleRevisions).where(eq(schema.articleRevisions.articleId, article.id));
    expect(after).toHaveLength(2);
    const trail2 = await db.select().from(schema.articleSources).where(eq(schema.articleSources.articleId, article.id));
    expect(trail2).toHaveLength(2);
  });

  it("flags a draft when a cited claim is later removed or its source becomes disputed", async () => {
    const article = await svc.createArticle(topicId, "Changing sources");
    await svc.generateOutline(article.id, { generator: fakeGenerator() });
    await svc.generateDraft(article.id, { generator: fakeGenerator() });
    const { db } = dbMod;
    const { and } = await import("drizzle-orm");
    const [src] = await db.select().from(schema.sources).where(and(eq(schema.sources.topicId, topicId), eq(schema.sources.url, "https://example.com/a")));
    await db.update(schema.sources).set({ verificationStatus: "disputed" }).where(eq(schema.sources.id, src.id));
    const view = await svc.getArticleView(article.id);
    expect(view.analysis.flaggedBlocks).toBeGreaterThanOrEqual(3);
    await db.update(schema.sources).set({ verificationStatus: "verified" }).where(eq(schema.sources.id, src.id));
  });

  it("locks generation once an article is approved", async () => {
    const article = await svc.createArticle(topicId, "Locked");
    await dbMod.db.update(schema.articles).set({ status: "approved" }).where(eq(schema.articles.id, article.id));
    await expect(svc.generateOutline(article.id, { generator: fakeGenerator() })).rejects.toThrow(/can't be changed/);
  });

  it("saves a human-edited outline and drops unusable claim keys", async () => {
    const article = await svc.createArticle(topicId, "Edited outline");
    const outline = await svc.saveOutline(article.id, {
      title: "My own title",
      angle: "",
      sections: [{ heading: "Only section", purpose: "x", claimKeys: [claimKeys[0], "bogus000"] }],
    });
    expect(outline.sections[0].claimKeys).toEqual([claimKeys[0]]);
    expect((await svc.getArticle(article.id)).title).toBe("My own title");
    await expect(svc.saveOutline(article.id, { title: "", sections: [] })).rejects.toThrow();
  });
});
