import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { OpenAiCompatibleClient } from "./openai-compatible";
import { OpenAiCompatibleJsonGenerator, getJsonGenerator } from "./json-generator";
import { AiConfigError, AiOutputError } from "./errors";

const schema = z.object({ title: z.string(), n: z.number() });
const cfg = { baseUrl: "https://example.test/v1", apiKey: "k", model: "m1", maxInputChars: 100, timeoutMs: 5000, jsonMode: true, retryDelayMs: 0 };
const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

describe("OpenAiCompatibleJsonGenerator", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns validated data, the model that answered, and uses the requested token budget", async () => {
    const fetchMock = vi.fn(async (_u: string, init?: RequestInit) => {
      const model = JSON.parse(init!.body as string).model;
      return model === "m1" ? new Response("busy", { status: 503 }) : reply('```json\n{"title":"T","n":2}\n```');
    });
    vi.stubGlobal("fetch", fetchMock);
    const gen = new OpenAiCompatibleJsonGenerator(new OpenAiCompatibleClient({ ...cfg, fallbackModels: ["m2"] }));
    const out = await gen.generate({ system: "SYS", user: "USR", schema, jsonSchema: { type: "object" }, maxTokens: 1234 });
    expect(out).toEqual({ data: { title: "T", n: 2 }, model: "m2" });
    const last = JSON.parse((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as string);
    expect(last.max_tokens).toBe(1234);
    expect(last.messages[0].content).toMatch(/^SYS/);
    expect(last.messages[0].content).toMatch(/ONLY one JSON object/);
    expect(last.messages[1].content).toBe("USR");
  });

  it("rejects answers that don't match the schema", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply('{"title":"T","n":"two"}')));
    const gen = new OpenAiCompatibleJsonGenerator(new OpenAiCompatibleClient(cfg));
    await expect(gen.generate({ system: "s", user: "u", schema, jsonSchema: { type: "object" } })).rejects.toBeInstanceOf(AiOutputError);
  });
});

describe("getJsonGenerator", () => {
  it("picks the configured provider", () => {
    expect(getJsonGenerator({ ANTHROPIC_API_KEY: "sk-ant-x" }).name).toBe("anthropic");
    expect(getJsonGenerator({ AI_BASE_URL: "https://x/v1", AI_MODEL: "m" }).name).toBe("openai-compatible");
  });
  it("explains that the free rules mode can't write outlines or drafts", () => {
    expect(() => getJsonGenerator({})).toThrow(AiConfigError);
    expect(() => getJsonGenerator({ AI_PROVIDER: "rules" })).toThrow(/need an AI model/);
  });
});
