import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DraftSectionData } from "../db/schema";

// Needs a real Postgres with migrations applied: DATABASE_URL=... npm test
const run = process.env.DATABASE_URL ? describe : describe.skip;

run("review workflow (integration)", () => {
  let svc: typeof import("./service");
  let rev: typeof import("./review");
  let errs: typeof import("./errors");
  let schema: typeof import("../db/schema");
  let dbMod: typeof import("../db/client");
  let eq: typeof import("drizzle-orm").eq;
  let topicId: string;
  let verifiedKeys: string[] = [];
  let unverifiedKey = "";
  let unverifiedSourceId = "";

  const qaGenerator = (results: { id: string; verdict: string; note: string }[], beforeReturn?: () => Promise<void>) => ({
    name: "openai-compatible" as const,
    async generate(req: { schema: { parse: (v: unknown) => unknown } }) {
      await beforeReturn?.();
      return { data: req.schema.parse({ results }) as never, model: "fake-qa" };
    },
  });

  /** An article with a hand-made draft: one clean fact, one fact with an invented number, an open prompt, an unverified citation. */
  async function articleWithDraft(title: string, sections?: DraftSectionData[]) {
    const article = await svc.createArticle(topicId, title);
    const all = await svc.loadTopicClaims(topicId);
    const draft: DraftSectionData[] = sections ?? [
      {
        heading: "One",
        blocks: [
          { kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [verifiedKeys[0]] },
          { kind: "fact", text: "The renderer is up to 9x faster.", cites: [verifiedKeys[1]] },
          { kind: "fact", text: "Adobe found 91% use more than one model.", cites: [unverifiedKey] },
          { kind: "experience", text: "Tell us about a handoff that went wrong.", cites: [] },
        ],
      },
    ];
    await svc.persistDraft(article, title, draft, "ai:test", all);
    return svc.getArticle(article.id);
  }

  beforeAll(async () => {
    svc = await import("./service");
    rev = await import("./review");
    errs = await import("./errors");
    schema = await import("../db/schema");
    dbMod = await import("../db/client");
    ({ eq } = await import("drizzle-orm"));
    const [t] = await dbMod.db.insert(schema.topics).values({ title: "Review workflow topic", pillar: "design_engineering" }).returning();
    topicId = t.id;
    await dbMod.db.insert(schema.sources).values({
      topicId, url: "https://example.com/verified", title: "Release notes", verificationStatus: "verified",
      extractedClaims: [{ claim: "Version 4.2 shipped on March 3, 2025." }, { claim: "The renderer is up to 3x faster." }],
    });
    const [u] = await dbMod.db
      .insert(schema.sources)
      .values({ topicId, url: "https://example.com/unverified", title: "Adobe report", verificationStatus: "unverified", extractedClaims: [{ claim: "Adobe found 91% of professionals use more than one AI model." }] })
      .returning();
    unverifiedSourceId = u.id;
    const claims = await svc.loadTopicClaims(topicId);
    verifiedKeys = claims.filter((c) => c.verification === "verified").map((c) => c.key);
    unverifiedKey = claims.find((c) => c.verification === "unverified")!.key;
  });

  afterAll(async () => {
    await dbMod.db.delete(schema.articles).where(eq(schema.articles.topicId, topicId)); // articles and sources outlive their topic,
    await dbMod.db.delete(schema.sources).where(eq(schema.sources.topicId, topicId)); // so clean them up explicitly
    await dbMod.db.delete(schema.topics).where(eq(schema.topics.id, topicId));
    await dbMod.pool.end();
  });

  it("refuses edits from a stale page and records human edits as revisions", async () => {
    const a = await articleWithDraft("Stale test");
    const v = a.updatedAt.toISOString();
    await rev.saveBlock(a.id, v, 0, 0, { text: "Version 4.2 shipped in March 2025?" }).catch(() => {});
    await expect(rev.saveBlock(a.id, v, 0, 0, { text: "Version 4.2 shipped on March 3, 2025, as planned." })).rejects.toBeInstanceOf(errs.StaleDraftError);
    const fresh = await svc.getArticle(a.id);
    await rev.saveBlock(a.id, fresh.updatedAt.toISOString(), 0, 0, { text: "Version 4.2 shipped on March 3, 2025, as planned." });
    const revisions = await dbMod.db.select().from(schema.articleRevisions).where(eq(schema.articleRevisions.articleId, a.id));
    expect(revisions.filter((r) => r.editor === "human").length).toBeGreaterThanOrEqual(1);
  });

  it("re-checks a block after every edit and turns prompts into the author's own words", async () => {
    const a = await articleWithDraft("Edit test");
    const view = async () => svc.getArticleView(a.id);
    let v = await view();
    expect(v.analysis.flaggedBlocks).toBe(1); // the invented 9x
    expect(v.analysis.openPlaceholders).toBe(1);
    expect(v.article.factualUncertaintyFlag).toBe(true);

    await rev.saveBlock(a.id, v.version, 0, 1, { text: "The renderer is up to 3x faster." });
    v = await view();
    expect(v.analysis.flaggedBlocks).toBe(0);
    expect(v.article.factualUncertaintyFlag).toBe(false);

    await rev.saveBlock(a.id, v.version, 0, 3, { text: "Last spring a handoff broke our easing in 2 releases." });
    v = await view();
    expect(v.analysis.openPlaceholders).toBe(0);
    expect(v.article.blocks[0].blocks[3].kind).toBe("own");
    expect(v.analysis.flaggedBlocks).toBe(0); // the author's own numbers are theirs
    expect(v.article.body).toContain("Last spring a handoff broke our easing in 2 releases.");
  });

  it("blocks approval with every reason, then approves once each is resolved", async () => {
    const a = await articleWithDraft("Approval test");
    await expect(rev.approveArticle(a.id)).rejects.toThrow(/Cannot approve from status "draft"/);
    await rev.submitForReview(a.id);

    const blocked = await rev.approveArticle(a.id).catch((e) => e);
    expect(blocked).toBeInstanceOf(errs.ApprovalBlockedError);
    const reasons = (blocked as InstanceType<typeof errs.ApprovalBlockedError>).reasons.join(" | ");
    expect(reasons).toMatch(/aren't backed by a usable source/); // the invented 9x
    expect(reasons).toMatch(/unverified/);
    expect(reasons).toMatch(/your turn/);
    expect((await svc.getArticle(a.id)).status).toBe("in_review");

    // submit for review is allowed while in review (edits are allowed), so fix everything
    let v = (await svc.getArticleView(a.id)).version;
    await rev.saveBlock(a.id, v, 0, 1, { text: "The renderer is up to 3x faster." });
    v = (await svc.getArticleView(a.id)).version;
    await rev.saveBlock(a.id, v, 0, 3, { text: "It happened to us twice." });
    await rev.setSourceVerification(unverifiedSourceId, "verified");

    await rev.approveArticle(a.id);
    const approved = await svc.getArticle(a.id);
    expect(approved.status).toBe("approved");
    const log = await dbMod.db.select().from(schema.articleRevisions).where(eq(schema.articleRevisions.articleId, a.id));
    expect(log.map((r) => r.diffSummary)).toEqual(expect.arrayContaining(["Submitted for review.", "Approved."]));

    // approved articles are locked until sent back
    const version = approved.updatedAt.toISOString();
    await expect(rev.saveBlock(a.id, version, 0, 0, { text: "Sneaky edit." })).rejects.toBeInstanceOf(errs.ArticleLockedError);
    await rev.requestChanges(a.id);
    expect((await svc.getArticle(a.id)).status).toBe("changes_requested");
    await rev.saveBlock(a.id, (await svc.getArticleView(a.id)).version, 0, 0, { text: "Version 4.2 shipped on March 3, 2025." });
    await rev.setSourceVerification(unverifiedSourceId, "unverified");
  });

  it("won't submit an empty draft", async () => {
    const empty = await svc.createArticle(topicId, "Empty one");
    await expect(rev.submitForReview(empty.id)).rejects.toThrow(/Write a draft first/);
  });

  it("holds approval for sensitive articles until reviewed, and any edit resets that review", async () => {
    const a = await articleWithDraft("Sensitive test", [
      { heading: "One", blocks: [{ kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [verifiedKeys[0]] }] },
    ]);
    await rev.submitForReview(a.id);
    await rev.setSensitive(a.id, { requires: true, reviewed: false });
    await expect(rev.approveArticle(a.id)).rejects.toThrow(/Sensitive-claim review/);
    await rev.setSensitive(a.id, { requires: true, reviewed: true });
    expect((await svc.getArticle(a.id)).sensitiveReviewCompletedAt).not.toBeNull();

    await rev.saveBlock(a.id, (await svc.getArticleView(a.id)).version, 0, 0, { text: "Version 4.2 shipped on March 3, 2025, to everyone." });
    expect((await svc.getArticle(a.id)).sensitiveReviewCompletedAt).toBeNull(); // content changed
    await expect(rev.approveArticle(a.id)).rejects.toThrow(/Sensitive-claim review/);

    await rev.setSensitive(a.id, { requires: true, reviewed: true });
    await rev.approveArticle(a.id);
    expect((await svc.getArticle(a.id)).status).toBe("approved");
  });

  it("AI fact-check notes block approval until the editor edits or dismisses them", async () => {
    const a = await articleWithDraft("QA test", [
      { heading: "One", blocks: [{ kind: "fact", text: "The renderer is always 3x faster.", cites: [verifiedKeys[1]] }, { kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [verifiedKeys[0]] }] },
    ]);
    const out = await rev.runFactCheck(a.id, {
      generator: qaGenerator([
        { id: "s0b0", verdict: "overstated", note: "Says 'always' where the source says 'up to'." },
        { id: "s0b1", verdict: "supported", note: "" },
        { id: "s7b7", verdict: "unsupported", note: "no such block" },
      ]),
    });
    expect(out).toMatchObject({ checked: 2, concerns: 1, model: "fake-qa" });
    let view = await svc.getArticleView(a.id);
    expect(view.analysis.qaConcerns).toBe(1);
    expect(view.article.factualUncertaintyFlag).toBe(true);
    await rev.submitForReview(a.id);
    await expect(rev.approveArticle(a.id)).rejects.toThrow(/fact-check/);

    // dismissing counts as the editor's decision (the page version changed when the status did)
    await rev.dismissNote(a.id, (await svc.getArticleView(a.id)).version, 0, 0);
    view = await svc.getArticleView(a.id);
    expect(view.analysis.qaConcerns).toBe(0);
    expect(view.article.blocks[0].blocks[0].qa?.dismissed).toBe(true);
    await rev.approveArticle(a.id);
  });

  it("editing a flagged block clears its AI note", async () => {
    const a = await articleWithDraft("QA edit", [{ heading: "One", blocks: [{ kind: "fact", text: "The renderer is always 3x faster.", cites: [verifiedKeys[1]] }] }]);
    await rev.runFactCheck(a.id, { generator: qaGenerator([{ id: "s0b0", verdict: "overstated", note: "n" }]) });
    const v = await svc.getArticleView(a.id);
    expect(v.analysis.qaConcerns).toBe(1);
    await rev.saveBlock(a.id, v.version, 0, 0, { text: "The renderer is up to 3x faster." });
    const after = await svc.getArticleView(a.id);
    expect(after.article.blocks[0].blocks[0].qa).toBeUndefined();
    expect(after.analysis.qaConcerns).toBe(0);
  });

  it("fact-check keeps the sensitive review, skips drafts with nothing to check, and refuses stale results", async () => {
    const a = await articleWithDraft("QA misc", [{ heading: "One", blocks: [{ kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [verifiedKeys[0]] }] }]);
    await rev.setSensitive(a.id, { requires: true, reviewed: true });
    await rev.runFactCheck(a.id, { generator: qaGenerator([{ id: "s0b0", verdict: "supported", note: "" }]) });
    expect((await svc.getArticle(a.id)).sensitiveReviewCompletedAt).not.toBeNull();

    const none = await articleWithDraft("Nothing to check", [{ heading: "One", blocks: [{ kind: "voice", text: "Framing only.", cites: [] }] }]);
    const res = await rev.runFactCheck(none.id, { generator: { name: "openai-compatible", generate: async () => { throw new Error("must not be called"); } } });
    expect(res.checked).toBe(0);

    const stale = await articleWithDraft("QA stale", [{ heading: "One", blocks: [{ kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [verifiedKeys[0]] }] }]);
    await expect(
      rev.runFactCheck(stale.id, {
        generator: qaGenerator([{ id: "s0b0", verdict: "overstated", note: "n" }], async () => {
          await dbMod.db.update(schema.articles).set({ updatedAt: new Date(Date.now() + 5000) }).where(eq(schema.articles.id, stale.id));
        }),
      }),
    ).rejects.toBeInstanceOf(errs.StaleDraftError);
  });

  it("supports moving, adding and deleting blocks", async () => {
    const a = await articleWithDraft("Structure", [{ heading: "One", blocks: [{ kind: "voice", text: "First.", cites: [] }, { kind: "voice", text: "Second.", cites: [] }] }]);
    const ver = async () => (await svc.getArticleView(a.id)).version;
    await rev.shiftBlock(a.id, await ver(), 0, 0, 1);
    await rev.insertBlock(a.id, await ver(), 0, "own", "My view.", []);
    await rev.retitleSection(a.id, await ver(), 0, "Renamed");
    let saved = await svc.getArticle(a.id);
    expect(saved.blocks[0].heading).toBe("Renamed");
    expect(saved.blocks[0].blocks.map((b) => b.text)).toEqual(["Second.", "First.", "My view."]);
    await rev.removeBlock(a.id, await ver(), 0, 0);
    saved = await svc.getArticle(a.id);
    expect(saved.blocks[0].blocks.map((b) => b.text)).toEqual(["First.", "My view."]);
    expect(saved.body).toContain("## Renamed");
  });
});
