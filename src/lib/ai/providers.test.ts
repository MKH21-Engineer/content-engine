import { afterEach, describe, expect, it, vi } from "vitest";
import { getClaimExtractor } from "./claim-extractor";
import { OpenAiCompatibleClaimExtractor, parseJsonObject } from "./openai-compatible";
import { AiConfigError, AiOutputError, AiProviderError, describeAiError } from "./errors";

describe("getClaimExtractor", () => {
  it("falls back to the free rules extractor with no settings", () => {
    expect(getClaimExtractor({}).name).toBe("rules");
    expect(getClaimExtractor({ ANTHROPIC_API_KEY: "  ", AI_BASE_URL: "" }).name).toBe("rules");
  });
  it("auto-detects Anthropic, then an OpenAI-compatible provider", () => {
    expect(getClaimExtractor({ ANTHROPIC_API_KEY: "sk-ant-x" }).name).toBe("anthropic");
    expect(getClaimExtractor({ AI_BASE_URL: "http://localhost:11434/v1", AI_MODEL: "llama3.2" }).name).toBe("openai-compatible");
  });
  it("lets AI_PROVIDER override auto-detection even when an Anthropic key is present", () => {
    const base = { ANTHROPIC_API_KEY: "sk-ant-x", AI_BASE_URL: "https://x/v1", AI_MODEL: "m", AI_API_KEY: "k" };
    expect(getClaimExtractor({ ...base, AI_PROVIDER: "openai-compatible" }).name).toBe("openai-compatible");
    expect(getClaimExtractor({ ...base, AI_PROVIDER: "rules" }).name).toBe("rules");
    expect(getClaimExtractor({ ...base, AI_PROVIDER: "anthropic" }).name).toBe("anthropic");
  });
  it("reports clear configuration mistakes", () => {
    expect(() => getClaimExtractor({ AI_PROVIDER: "anthropic" })).toThrow(AiConfigError);
    expect(() => getClaimExtractor({ AI_PROVIDER: "openai-compatible", AI_MODEL: "m" })).toThrow(AiConfigError);
    expect(() => getClaimExtractor({ AI_PROVIDER: "gpt" })).toThrow(AiConfigError);
  });
});

describe("parseJsonObject", () => {
  it("handles plain JSON, code fences and surrounding chatter", () => {
    const obj = { claims: [{ claim: "a", quote: "b" }] };
    expect(parseJsonObject(JSON.stringify(obj))).toEqual(obj);
    expect(parseJsonObject("```json\n" + JSON.stringify(obj) + "\n```")).toEqual(obj);
    expect(parseJsonObject("Sure! Here you go: " + JSON.stringify(obj) + " Hope that helps.")).toEqual(obj);
  });
  it("throws AiOutputError for anything else", () => {
    expect(() => parseJsonObject("no json here")).toThrow(AiOutputError);
    expect(() => parseJsonObject("{ broken json")).toThrow(AiOutputError);
  });
});

describe("OpenAiCompatibleClaimExtractor", () => {
  const cfg = { baseUrl: "https://example.test/v1/", apiKey: "secret", model: "m1", maxInputChars: 50, timeoutMs: 5000, jsonMode: true };
  const input = { url: "https://e.com", title: "T", pageText: "x".repeat(200), topicTitle: "Topic" };
  const reply = (content: unknown, status = 200) =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });

  afterEach(() => vi.unstubAllGlobals());

  it("sends the right request and returns parsed claims", async () => {
    const fetchMock = vi.fn(async () => reply('```json\n{"claims":[{"claim":"c","quote":"q"}]}\n```'));
    vi.stubGlobal("fetch", fetchMock);
    const out = await new OpenAiCompatibleClaimExtractor(cfg).extract(input);
    expect(out).toEqual([{ claim: "c", quote: "q" }]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer secret");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("m1");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[1].content).toContain("x".repeat(50));
    expect(body.messages[1].content).not.toContain("x".repeat(51)); // input is truncated
  });

  it("omits the auth header without a key and JSON mode when disabled", async () => {
    const fetchMock = vi.fn(async () => reply('{"claims":[]}'));
    vi.stubGlobal("fetch", fetchMock);
    await new OpenAiCompatibleClaimExtractor({ ...cfg, apiKey: undefined, jsonMode: false }).extract(input);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
    expect(JSON.parse(init.body as string).response_format).toBeUndefined();
  });

  it("maps failures to clear errors", async () => {
    const run = async (r: () => Promise<Response>) => {
      vi.stubGlobal("fetch", vi.fn(r));
      return new OpenAiCompatibleClaimExtractor(cfg).extract(input).catch((e) => e);
    };
    const e429 = await run(async () => new Response("quota", { status: 429 }));
    expect(e429).toBeInstanceOf(AiProviderError);
    expect(describeAiError(e429)).toMatchObject({ status: 429 });
    expect(describeAiError(await run(async () => new Response("no", { status: 401 })))?.message).toMatch(/AI_API_KEY/);
    expect(describeAiError(await run(async () => new Response("no", { status: 404 })))?.message).toMatch(/AI_MODEL/);
    expect(describeAiError(await run(async () => new Response("bad", { status: 503 })))?.message).toMatch(/temporarily/);
    expect(describeAiError(await run(async () => { throw new TypeError("fetch failed"); }))?.message).toMatch(/AI_BASE_URL/);
    expect(describeAiError(await run(async () => reply("sorry, I cannot do that")))?.message).toMatch(/couldn't be read/);
    expect(describeAiError(await run(async () => reply('{"claims":"nope"}')))?.message).toMatch(/couldn't be read/);
    expect(describeAiError(await run(async () => new Response("{}", { status: 200 })))?.message).toMatch(/couldn't be read/);
  });
});
