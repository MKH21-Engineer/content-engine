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
  /** Optional "thinking" level (low/medium/high) for reasoning models; sent as reasoning_effort when set. */
  reasoningEffort?: string;
  /** Base delay between retries of temporary failures (doubles each retry). Default 1500 ms. */
  retryDelayMs?: number;
  /** Other models to try, in order, when the main one stays busy, rate-limited or unreachable. */
  fallbackModels?: string[];
}

const MAX_ATTEMPTS = 3;
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

/** Failures worth trying another model for: busy, rate-limited, unreachable or slow. */
function isTemporary(err: AiProviderError): boolean {
  return err.status === 0 || RETRYABLE_STATUS.has(err.status);
}
const MAX_RETRY_AFTER_MS = 15_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
 * Temporary failures (rate limit, 5xx, dropped connection) are retried twice with a short backoff.
 */
export class OpenAiCompatibleClaimExtractor implements ClaimExtractor {
  readonly name = "openai-compatible" as const;
  constructor(private cfg: OpenAiCompatibleConfig) {}

  async extract(input: ExtractInput): Promise<Candidate[]> {
    const { model, fallbackModels = [] } = this.cfg;
    const models = [model, ...fallbackModels.filter((m) => m && m !== model)];
    for (let i = 0; i < models.length; i++) {
      try {
        const claims = await this.callModel(models[i], input);
        if (i > 0) console.warn(`[ai] ${model} was unavailable; used fallback model ${models[i]}.`);
        return claims;
      } catch (err) {
        const hasNext = i < models.length - 1;
        if (hasNext && err instanceof AiProviderError && isTemporary(err)) continue;
        throw err;
      }
    }
    throw new AiOutputError(); // unreachable: models always has at least one entry
  }

  private async callModel(model: string, input: ExtractInput): Promise<Candidate[]> {
    const { baseUrl, apiKey, maxInputChars, timeoutMs, jsonMode, reasoningEffort, retryDelayMs = 1500 } = this.cfg;
    const body = JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 4096,
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      messages: [
        { role: "system", content: CLAIM_SYSTEM_PROMPT + JSON_ONLY_INSTRUCTION },
        { role: "user", content: buildUserContent({ ...input, pageText: input.pageText.slice(0, maxInputChars) }) },
      ],
    });
    const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;

    for (let attempt = 1; ; attempt++) {
      let res: Response | null = null;
      let failure: AiProviderError;
      try {
        res = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) return await this.parse(res);
        failure = new AiProviderError(res.status, (await res.text().catch(() => "")).slice(0, 300));
      } catch (err) {
        if (err instanceof AiOutputError) throw err;
        failure = new AiProviderError(0, (err as Error).name === "TimeoutError" ? "timeout" : "network");
      }

      const retryable = failure.status === 0 ? failure.detail !== "timeout" : RETRYABLE_STATUS.has(failure.status);
      if (!retryable || attempt >= MAX_ATTEMPTS) {
        // Visible in the dev-server terminal; never includes the API key.
        console.error(`[ai] ${model} failed after ${attempt} attempt(s): status ${failure.status} ${failure.detail.slice(0, 200)}`);
        throw failure;
      }
      const retryAfter = Number(res?.headers.get("retry-after"));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, MAX_RETRY_AFTER_MS) : retryDelayMs * 2 ** (attempt - 1);
      await sleep(wait);
    }
  }

  private async parse(res: Response): Promise<Candidate[]> {
    const data = (await res.json().catch(() => null)) as { choices?: { message?: { content?: unknown } }[] } | null;
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new AiOutputError();
    const parsed = claimsResultSchema.safeParse(parseJsonObject(content));
    if (!parsed.success) throw new AiOutputError();
    return parsed.data.claims;
  }
}
