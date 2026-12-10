import { AiOutputError, AiProviderError } from "./errors";
import { CLAIM_SYSTEM_PROMPT, JSON_ONLY_INSTRUCTION, buildUserContent, claimsResultSchema } from "./prompt";
import type { Candidate } from "../extract/claims";
import type { ClaimExtractor, ExtractInput } from "./types";

export interface OpenAiCompatibleConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  /** Page text sent to the model is cut to this many characters (free tiers have small per-minute token limits). */
  maxInputChars: number;
  timeoutMs: number;
  /** Ask the provider for JSON mode. Turn off for models/providers that reject response_format. */
  jsonMode: boolean;
}

/** Pulls the first JSON object out of a model reply, tolerating code fences and chatter around it. */
export function parseJsonObject(content: string): unknown {
  const unfenced = content.replace(/```(?:json)?/gi, "");
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start === -1 || end <= start) throw new AiOutputError();
  try {
    return JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    throw new AiOutputError();
  }
}

/**
 * Works with any provider that speaks the OpenAI chat-completions format: Google Gemini (free tier),
 * Groq, OpenRouter, a local Ollama or LM Studio server, and others.
 */
export class OpenAiCompatibleClaimExtractor implements ClaimExtractor {
  readonly name = "openai-compatible" as const;
  constructor(private cfg: OpenAiCompatibleConfig) {}

  async extract(input: ExtractInput): Promise<Candidate[]> {
    const { baseUrl, apiKey, model, maxInputChars, timeoutMs, jsonMode } = this.cfg;
    const body = {
      model,
      temperature: 0,
      max_tokens: 3000,
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: CLAIM_SYSTEM_PROMPT + JSON_ONLY_INSTRUCTION },
        { role: "user", content: buildUserContent({ ...input, pageText: input.pageText.slice(0, maxInputChars) }) },
      ],
    };

    let res: Response;
    try {
      res = await fetch(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new AiProviderError(0, (err as Error).name === "TimeoutError" ? "timeout" : "network");
    }
    if (!res.ok) throw new AiProviderError(res.status, (await res.text().catch(() => "")).slice(0, 300));

    const data = (await res.json().catch(() => null)) as { choices?: { message?: { content?: unknown } }[] } | null;
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new AiOutputError();
    const parsed = claimsResultSchema.safeParse(parseJsonObject(content));
    if (!parsed.success) throw new AiOutputError();
    return parsed.data.claims;
  }
}
