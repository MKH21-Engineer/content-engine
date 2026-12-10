import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Needs a real Postgres with migrations applied: DATABASE_URL=... npm test
const run = process.env.DATABASE_URL ? describe : describe.skip;

const filler = "Version 4.2 shipped on March 3, 2025. The new renderer is up to 3x faster than the old one on typical scenes. ".repeat(5);
const html = `<html><head><title>Release notes</title><meta property="og:site_name" content="Example Docs"></head><body><article><p>${filler}</p></article></body></html>`;

run("addSource (integration)", () => {
  let topicId: string;
  let mod: typeof import("./add-source");
  let dbMod: typeof import("../db/client");
  let schema: typeof import("../db/schema");

  const fetchPage = vi.fn(async (url: string) => ({ finalUrl: url, html }));

  beforeAll(async () => {
    mod = await import("./add-source");
    dbMod = await import("../db/client");
    schema = await import("../db/schema");
    const [t] = await dbMod.db.insert(schema.topics).values({ title: "Renderer performance claims", pillar: "creative_technology" }).returning();
    topicId = t.id;
  });

  afterAll(async () => {
    const { eq } = await import("drizzle-orm");
    await dbMod.db.delete(schema.topics).where(eq(schema.topics.id, topicId));
    await dbMod.pool.end();
  });

  it("saves metadata and only the claims whose quotes exist on the page", async () => {
    const extractor = {
      name: "anthropic" as const,
      extract: async () => [
        { claim: "Version 4.2 shipped March 3, 2025.", quote: "Version 4.2 shipped on March 3, 2025." },
        { claim: "It also halves memory use.", quote: "Memory usage is cut in half across all scenes" },
      ],
    };
    const { source, notes } = await mod.addSource({ topicId, url: "https://example.com/release#top" }, { fetchPage, extractor });
    expect(source.url).toBe("https://example.com/release");
    expect(source.title).toBe("Release notes");
    expect(source.publisher).toBe("Example Docs");
    expect(source.fetchedAt).toBeInstanceOf(Date);
    expect(source.verificationStatus).toBe("unverified");
    expect(source.extractedClaims).toEqual([{ claim: "Version 4.2 shipped March 3, 2025.", quote: "Version 4.2 shipped on March 3, 2025." }]);
    expect(notes.join(" ")).toMatch(/discarded/);
  });

  it("rejects a duplicate link for the same topic", async () => {
    await expect(mod.addSource({ topicId, url: "https://example.com/release" }, { fetchPage, extractor: null })).rejects.toBeInstanceOf(mod.DuplicateSourceError);
  });

  it("saves metadata only when no extractor is configured", async () => {
    const { source, notes } = await mod.addSource({ topicId, url: "https://example.com/other" }, { fetchPage, extractor: null });
    expect(source.extractedClaims).toEqual([]);
    expect(notes.join(" ")).toMatch(/switched off/);
  });

  it("does not fetch when saving the link only", async () => {
    const spy = vi.fn(fetchPage);
    const { source } = await mod.addSource({ topicId, url: "https://example.com/linkonly", fetch: false }, { fetchPage: spy, extractor: null });
    expect(spy).not.toHaveBeenCalled();
    expect(source.title).toBeNull();
    expect(source.fetchedAt).toBeNull();
  });

  const factsHtml = `<html><head><title>Facts</title></head><body><article><p>${"Version 4.2 shipped on March 3, 2025 with a rewritten renderer. ".repeat(8)}The new renderer is up to 3x faster than the old one on typical scenes.</p></article></body></html>`;
  const busyExtractor = (status: number) => ({
    name: "openai-compatible" as const,
    extract: async () => {
      const { AiProviderError } = await import("../ai/errors");
      throw new AiProviderError(status, "high demand");
    },
  });

  it("falls back to rules-picked claims when the AI is busy, and says so", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { source, notes } = await mod.addSource(
      { topicId, url: "https://example.com/busy" },
      { fetchPage: async (url) => ({ finalUrl: url, html: factsHtml }), extractor: busyExtractor(503) },
    );
    expect(source.extractedClaims.length).toBeGreaterThan(0);
    expect(notes.join(" ")).toMatch(/busy or unreachable/);
    expect(notes.join(" ")).toMatch(/simple rules/);
  });

  it("still fails loudly for problems the editor must fix, and when fallback is off", async () => {
    const page = { fetchPage: async (url: string) => ({ finalUrl: url, html: factsHtml }) };
    await expect(mod.addSource({ topicId, url: "https://example.com/badkey" }, { ...page, extractor: busyExtractor(401) })).rejects.toThrow();
    await expect(
      mod.addSource({ topicId, url: "https://example.com/nofallback" }, { ...page, extractor: busyExtractor(503), fallbackToRules: false }),
    ).rejects.toThrow();
    const { eq } = await import("drizzle-orm");
    const saved = await dbMod.db.select().from(schema.sources).where(eq(schema.sources.topicId, topicId));
    expect(saved.some((s) => s.url.endsWith("/badkey") || s.url.endsWith("/nofallback"))).toBe(false); // nothing half-saved
  });

  it("blocks private URLs before any fetch and rejects unknown topics", async () => {
    const spy = vi.fn(fetchPage);
    await expect(mod.addSource({ topicId, url: "http://169.254.169.254/latest" }, { fetchPage: spy, extractor: null })).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
    await expect(
      mod.addSource({ topicId: "00000000-0000-4000-8000-000000000000", url: "https://example.com/x" }, { fetchPage: spy, extractor: null }),
    ).rejects.toBeInstanceOf(mod.TopicNotFoundError);
  });
});
