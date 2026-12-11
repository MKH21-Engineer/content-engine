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
const MAX_RETRY_AFTER_MS = 15_000;

/** Failures worth trying another model for: busy, rate-limited, unreachable or slow. */
function isTemporary(err: AiProviderError): boolean {
  return err.status === 0 || RETRYABLE_STATUS.has(err.status);
}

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
 * Low-level client for any provider that speaks the OpenAI chat-completions format: Google Gemini (free tier),
 * Groq, OpenRouter, a local Ollama or LM Studio server, and others.
 * Temporary failures (rate limit, 5xx, dropped connection) are retried twice with a short backoff, then the
 * next fallback model is tried. Returns the parsed JSON object and the model that actually answered.
 */
export class OpenAiCompatibleClient {
  constructor(private cfg: OpenAiCompatibleConfig) {}

  async chatJson(system: string, user: string, opts: { maxTokens?: number } = {}): Promise<{ json: unknown; model: string }> {
    const { model, fallbackModels = [] } = this.cfg;
    const models = [model, ...fallbackModels.filter((m) => m && m !== model)];
    for (let i = 0; i < models.length; i++) {
      try {
        const json = await this.callModel(models[i], system, user, opts.maxTokens ?? 4096);
        if (i > 0) console.warn(`[ai] ${model} was unavailable; used fallback model ${models[i]}.`);
        return { json, model: models[i] };
      } catch (err) {
        const hasNext = i < models.length - 1;
        if (hasNext && err instanceof AiProviderError && isTemporary(err)) continue;
        throw err;
      }
    }
    throw new AiOutputError(); // unreachable: models always has at least one entry
  }

  private async callModel(model: string, system: string, user: string, maxTokens: number): Promise<unknown> {
    const { baseUrl, apiKey, timeoutMs, jsonMode, reasoningEffort, retryDelayMs = 1500 } = this.cfg;
    const body = JSON.stringify({
      model,
      temperature: 0,
      max_tokens: maxTokens,
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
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

  private async parse(res: Response): Promise<unknown> {
    const data = (await res.json().catch(() => null)) as { choices?: { message?: { content?: unknown } }[] } | null;
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new AiOutputError();
    return parseJsonObject(content);
  }
}

/** Claim extraction on top of the shared client. */
export class OpenAiCompatibleClaimExtractor implements ClaimExtractor {
  readonly name = "openai-compatible" as const;
  private client: OpenAiCompatibleClient;
  constructor(private cfg: OpenAiCompatibleConfig) {
    this.client = new OpenAiCompatibleClient(cfg);
  }

  async extract(input: ExtractInput): Promise<Candidate[]> {
    const { json } = await this.client.chatJson(
      CLAIM_SYSTEM_PROMPT + JSON_ONLY_INSTRUCTION,
      buildUserContent({ ...input, pageText: input.pageText.slice(0, this.cfg.maxInputChars) }),
    );
    const parsed = claimsResultSchema.safeParse(json);
    if (!parsed.success) throw new AiOutputError();
    return parsed.data.claims;
  }
}
