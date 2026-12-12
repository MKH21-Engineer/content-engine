import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DraftSectionData } from "@/lib/db/schema";

const { Redirect } = vi.hoisted(() => ({ Redirect: class extends Error {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
  notFound: () => {
    throw new Error("notFound");
  },
}));

// Needs a real Postgres with migrations applied: DATABASE_URL=... npm test
const run = process.env.DATABASE_URL ? describe : describe.skip;

run("review actions (form wiring)", () => {
  let A: typeof import("./review-actions");
  let svc: typeof import("@/lib/articles/service");
  let schema: typeof import("@/lib/db/schema");
  let dbMod: typeof import("@/lib/db/client");
  let eq: typeof import("drizzle-orm").eq;
  let topicId = "";
  let sourceId = "";
  let keys: string[] = [];

  /** Calls a server action like the browser would, and returns the page it redirects to. */
  async function call(action: (fd: FormData) => Promise<void>, fields: Record<string, string | string[]>): Promise<URL> {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) for (const item of Array.isArray(v) ? v : [v]) fd.append(k, item);
    try {
      await action(fd);
    } catch (err) {
      if (err instanceof Redirect) return new URL(err.message, "http://localhost");
      throw err;
    }
    throw new Error("expected a redirect");
  }

  const fresh = async (id: string) => ({ articleId: id, v: (await svc.getArticle(id)).updatedAt.toISOString() });

  async function newArticle(title: string, sections: DraftSectionData[]) {
    const a = await svc.createArticle(topicId, title);
    await svc.persistDraft(a, title, sections, "ai:test", await svc.loadTopicClaims(topicId));
    return a.id;
  }

  beforeAll(async () => {
    A = await import("./review-actions");
    svc = await import("@/lib/articles/service");
    schema = await import("@/lib/db/schema");
    dbMod = await import("@/lib/db/client");
    ({ eq } = await import("drizzle-orm"));
    const [t] = await dbMod.db.insert(schema.topics).values({ title: "Action wiring topic", pillar: "design_engineering" }).returning();
    topicId = t.id;
    const [s] = await dbMod.db
      .insert(schema.sources)
      .values({
        topicId, url: "https://example.com/wiring", title: "Wiring source", verificationStatus: "unverified",
        extractedClaims: [{ claim: "Version 4.2 shipped on March 3, 2025." }, { claim: "The renderer is up to 3x faster." }],
      })
      .returning();
    sourceId = s.id;
    keys = (await svc.loadTopicClaims(topicId)).map((c) => c.key);
  });

  afterAll(async () => {
    await dbMod.db.delete(schema.articles).where(eq(schema.articles.topicId, topicId));
    await dbMod.db.delete(schema.sources).where(eq(schema.sources.topicId, topicId));
    await dbMod.db.delete(schema.topics).where(eq(schema.topics.id, topicId));
    await dbMod.pool.end();
  });

  it("saves an edited block with the claims ticked in the form, and returns to that block", async () => {
    const id = await newArticle("Wiring one", [{ heading: "One", blocks: [{ kind: "fact", text: "Draft text.", cites: [] }] }]);
    const url = await call(A.saveBlockAction, { ...(await fresh(id)), si: "0", bi: "0", text: "Version 4.2 shipped on March 3, 2025.", kind: "fact", cite: [keys[0]] });
    expect(url.pathname).toBe(`/admin/articles/${id}`);
    expect(url.hash).toBe("#s0b0");
    expect(url.searchParams.has("notice")).toBe(false);
    const saved = await svc.getArticle(id);
    expect(saved.blocks[0].blocks[0]).toEqual({ kind: "fact", text: "Version 4.2 shipped on March 3, 2025.", cites: [keys[0]] });
    expect(saved.body).toContain("[^1]");
  });

  it("shows a plain notice instead of editing from a stale page", async () => {
    const id = await newArticle("Wiring stale", [{ heading: "One", blocks: [{ kind: "voice", text: "Hello.", cites: [] }] }]);
    const url = await call(A.saveBlockAction, { articleId: id, v: "2000-01-01T00:00:00.000Z", si: "0", bi: "0", text: "Changed." });
    expect(url.searchParams.get("notice")).toMatch(/changed since you opened/);
    expect((await svc.getArticle(id)).blocks[0].blocks[0].text).toBe("Hello.");
  });

  it("moves, adds, renames, deletes and answers prompts through the forms", async () => {
    const id = await newArticle("Wiring two", [
      { heading: "One", blocks: [{ kind: "voice", text: "First.", cites: [] }, { kind: "voice", text: "Second.", cites: [] }, { kind: "experience", text: "Your story?", cites: [] }] },
    ]);
    await call(A.moveBlockAction, { ...(await fresh(id)), si: "0", bi: "1", dir: "up" });
    expect((await svc.getArticle(id)).blocks[0].blocks.map((b) => b.text)).toEqual(["Second.", "First.", "Your story?"]);

    await call(A.addBlockAction, { ...(await fresh(id)), si: "0", text: "My own view.", kind: "own" });
    await call(A.renameSectionAction, { ...(await fresh(id)), si: "0", heading: "Renamed" });
    await call(A.saveBlockAction, { ...(await fresh(id)), si: "0", bi: "2", text: "It happened to us twice." });
    let saved = await svc.getArticle(id);
    expect(saved.blocks[0].heading).toBe("Renamed");
    expect(saved.blocks[0].blocks[2]).toMatchObject({ kind: "own", text: "It happened to us twice." });
    expect(saved.blocks[0].blocks[3]).toMatchObject({ kind: "own", text: "My own view." });

    const url = await call(A.deleteBlockAction, { ...(await fresh(id)), si: "0", bi: "0" });
    expect(url.hash).toBe("#sec0");
    saved = await svc.getArticle(id);
    expect(saved.blocks[0].blocks.map((b) => b.text)).toEqual(["First.", "It happened to us twice.", "My own view."]);
  });

  it("walks the approval flow: submit, blocked with reasons, fix, verify the source, approve, withdraw", async () => {
    const id = await newArticle("Wiring approval", [
      { heading: "One", blocks: [{ kind: "fact", text: "The renderer is up to 3x faster.", cites: [keys[1]] }, { kind: "experience", text: "Your story?", cites: [] }] },
    ]);
    const approve = async () => call(A.approveAction, await fresh(id));

    expect((await approve()).searchParams.get("notice")).toMatch(/Cannot approve from status/);
    expect((await call(A.submitReviewAction, await fresh(id))).searchParams.get("done")).toBe("Submitted for review.");

    const blocked = (await approve()).searchParams.get("notice") ?? "";
    expect(blocked).toMatch(/Can't approve yet/);
    expect(blocked).toMatch(/unverified/);
    expect(blocked).toMatch(/your turn/);
    expect((await svc.getArticle(id)).status).toBe("in_review");

    await call(A.saveBlockAction, { ...(await fresh(id)), si: "0", bi: "1", text: "We hit this twice last year." });
    await call(A.setSourceVerificationAction, { ...(await fresh(id)), sourceId, status: "verified" });
    const ok = await approve();
    expect(ok.searchParams.get("done")).toMatch(/^Approved/);
    expect((await svc.getArticle(id)).status).toBe("approved");

    // locked until withdrawn
    const locked = await call(A.saveBlockAction, { ...(await fresh(id)), si: "0", bi: "0", text: "Sneaky." });
    expect(locked.searchParams.get("notice")).toMatch(/can't be changed/);
    await call(A.requestChangesAction, await fresh(id));
    expect((await svc.getArticle(id)).status).toBe("changes_requested");
    await call(A.setSourceVerificationAction, { ...(await fresh(id)), sourceId, status: "unverified" });
  });

  it("records the sensitive-claims checkboxes", async () => {
    const id = await newArticle("Wiring sensitive", [{ heading: "One", blocks: [{ kind: "voice", text: "Hello.", cites: [] }] }]);
    await call(A.setSensitiveAction, { ...(await fresh(id)), requires: "on" });
    let a = await svc.getArticle(id);
    expect(a.requiresSensitiveReview).toBe(true);
    expect(a.sensitiveReviewCompletedAt).toBeNull();
    await call(A.setSensitiveAction, { ...(await fresh(id)), requires: "on", reviewed: "on" });
    a = await svc.getArticle(id);
    expect(a.sensitiveReviewCompletedAt).not.toBeNull();
    await call(A.setSensitiveAction, await fresh(id)); // both unticked
    a = await svc.getArticle(id);
    expect(a.requiresSensitiveReview).toBe(false);
  });

  it("sends bad ids back to the articles list", async () => {
    const url = await call(A.approveAction, { articleId: "not-a-uuid", v: "x" });
    expect(url.pathname).toBe("/admin/articles");
  });
});
