import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { getClaimExtractor } from "./claim-extractor";
import { OpenAiCompatibleClaimExtractor, parseJsonObject } from "./openai-compatible";
import { AiConfigError, AiOutputError, AiProviderError, describeAiError, isTemporaryAiFailure } from "./errors";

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
  const cfg = { baseUrl: "https://example.test/v1/", apiKey: "secret", model: "m1", maxInputChars: 50, timeoutMs: 5000, jsonMode: true, retryDelayMs: 0 };
  const input = { url: "https://e.com", title: "T", pageText: "x".repeat(200), topicTitle: "Topic" };
  const reply = (content: unknown, status = 200) =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });

  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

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

  it("retries temporary failures and then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('[{"error":{"message":"The model is overloaded."}}]', { status: 503 }))
      .mockResolvedValueOnce(new Response("slow down", { status: 429 }))
      .mockImplementation(async () => reply('{"claims":[{"claim":"c","quote":"q"}]}'));
    vi.stubGlobal("fetch", fetchMock);
    const out = await new OpenAiCompatibleClaimExtractor(cfg).extract(input);
    expect(out).toEqual([{ claim: "c", quote: "q" }]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("gives up after three attempts, logs the provider detail, and includes it in the message", async () => {
    const fetchMock = vi.fn(async () => new Response('{"error":{"message":"The model is overloaded. Please try again later."}}', { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const err = await new OpenAiCompatibleClaimExtractor(cfg).extract(input).catch((e) => e);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(err).toBeInstanceOf(AiProviderError);
    expect(describeAiError(err)?.message).toMatch(/503: The model is overloaded/);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("status 503"));
  });

  it("does not retry permanent errors or timeouts", async () => {
    const fetchMock = vi.fn(async () => new Response("no", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await new OpenAiCompatibleClaimExtractor(cfg).extract(input).catch(() => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const timeout = vi.fn(async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    });
    vi.stubGlobal("fetch", timeout);
    const err = await new OpenAiCompatibleClaimExtractor(cfg).extract(input).catch((e) => e);
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(describeAiError(err)?.message).toMatch(/too long/);
  });

  it("moves to the next model when the main one stays busy", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const model = JSON.parse(init!.body as string).model as string;
      calls.push(model);
      if (model === "m1") return new Response('{"error":{"message":"high demand"}}', { status: 503 });
      return reply('{"claims":[{"claim":"c","quote":"q"}]}');
    });
    vi.stubGlobal("fetch", fetchMock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = await new OpenAiCompatibleClaimExtractor({ ...cfg, fallbackModels: ["m1", "m2", "m3"] }).extract(input);
    expect(out).toEqual([{ claim: "c", quote: "q" }]);
    expect(calls).toEqual(["m1", "m1", "m1", "m2"]); // 3 attempts on m1, then m2 works; duplicate m1 ignored
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("fallback model m2"));
  });

  it("throws the last error when every model is busy", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    const err = await new OpenAiCompatibleClaimExtractor({ ...cfg, fallbackModels: ["m2"] }).extract(input).catch((e) => e);
    expect(err).toBeInstanceOf(AiProviderError);
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it("does not switch models for problems a different model can't fix", async () => {
    const fetchMock = vi.fn(async () => new Response("bad key", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await new OpenAiCompatibleClaimExtractor({ ...cfg, fallbackModels: ["m2"] }).extract(input).catch(() => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends reasoning_effort only when configured", async () => {
    const fetchMock = vi.fn(async () => reply('{"claims":[]}'));
    vi.stubGlobal("fetch", fetchMock);
    await new OpenAiCompatibleClaimExtractor({ ...cfg, reasoningEffort: "low" }).extract(input);
    await new OpenAiCompatibleClaimExtractor(cfg).extract(input);
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string));
    expect(bodies[0].reasoning_effort).toBe("low");
    expect(bodies[1].reasoning_effort).toBeUndefined();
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

describe("isTemporaryAiFailure", () => {
  const api = (status: number, message: string) =>
    Anthropic.APIError.generate(status, { type: "error", error: { type: "x", message } }, `${status} ${message}`, new Headers());

  it("treats busy, rate-limited and offline providers as temporary", () => {
    for (const status of [0, 429, 500, 503]) expect(isTemporaryAiFailure(new AiProviderError(status, ""))).toBe(true);
    expect(isTemporaryAiFailure(api(529, "overloaded"))).toBe(true);
    expect(isTemporaryAiFailure(api(429, "slow down"))).toBe(true);
    expect(isTemporaryAiFailure(new Anthropic.APIConnectionError({}))).toBe(true);
  });
  it("does not hide problems the editor must fix", () => {
    for (const status of [400, 401, 403, 404]) expect(isTemporaryAiFailure(new AiProviderError(status, ""))).toBe(false);
    expect(isTemporaryAiFailure(api(401, "invalid x-api-key"))).toBe(false);
    expect(isTemporaryAiFailure(api(400, "Your credit balance is too low to access the Anthropic API."))).toBe(false);
    expect(isTemporaryAiFailure(new AiConfigError("x"))).toBe(false);
    expect(isTemporaryAiFailure(new AiOutputError())).toBe(false);
    expect(isTemporaryAiFailure(new Error("boom"))).toBe(false);
  });
});
