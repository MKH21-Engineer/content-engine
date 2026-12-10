import Anthropic from "@anthropic-ai/sdk";
import type { Candidate } from "../extract/claims";
import { AiConfigError } from "./errors";
import { OpenAiCompatibleClaimExtractor } from "./openai-compatible";
import { CLAIM_SYSTEM_PROMPT, buildUserContent, claimsResultSchema } from "./prompt";
import { RulesClaimExtractor } from "./rules-extractor";
import type { ClaimExtractor, ExtractInput } from "./types";

export type { ClaimExtractor, ExtractInput } from "./types";

const TOOL: Anthropic.Tool = {
  name: "record_claims",
  description: "Record the claims extracted from the page.",
  input_schema: {
    type: "object",
    properties: {
      claims: {
        type: "array",
        items: {
          type: "object",
          properties: {
            claim: { type: "string", description: "Neutral one-sentence statement of the claim." },
            quote: { type: "string", description: "Exact verbatim excerpt from the page supporting the claim, under 25 words." },
          },
          required: ["claim", "quote"],
        },
      },
    },
    required: ["claims"],
  },
};

export class AnthropicClaimExtractor implements ClaimExtractor {
  readonly name = "anthropic" as const;
  private client: Anthropic;
  private model: string;

  constructor(apiKey: string, model = "claude-sonnet-5-5") {
    this.client = new Anthropic({ apiKey });
    this.model = model;
  }

  async extract(input: ExtractInput): Promise<Candidate[]> {
    const message = await this.client.messages.create({
      model: this.model,
      max_tokens: 4000,
      system: CLAIM_SYSTEM_PROMPT,
      tools: [TOOL],
      tool_choice: { type: "tool", name: TOOL.name },
      messages: [
        {
          role: "user",
          content: buildUserContent(input),
        },
      ],
    });
    const block = message.content.find((b) => b.type === "tool_use");
    if (!block || block.type !== "tool_use") return [];
    const parsed = claimsResultSchema.safeParse(block.input);
    return parsed.success ? parsed.data.claims : [];
  }
}

type Env = Record<string, string | undefined>;

/**
 * Picks the claim extractor from .env:
 *   AI_PROVIDER=anthropic | openai-compatible | rules   (optional; auto-detected when empty)
 * Auto-detect: ANTHROPIC_API_KEY set -> anthropic; else AI_BASE_URL + AI_MODEL set -> openai-compatible;
 * otherwise the free rules-based extractor, which needs no key.
 */
export function getClaimExtractor(env: Env = process.env): ClaimExtractor {
  const get = (k: string) => env[k]?.trim() || undefined;
  const provider = get("AI_PROVIDER")?.toLowerCase();
  const anthropicKey = get("ANTHROPIC_API_KEY");
  const baseUrl = get("AI_BASE_URL");
  const model = get("AI_MODEL");

  if (provider && !["anthropic", "openai-compatible", "rules", "none"].includes(provider)) {
    throw new AiConfigError(`AI_PROVIDER "${provider}" isn't recognised. Use anthropic, openai-compatible or rules.`);
  }
  if (provider === "rules" || provider === "none") return new RulesClaimExtractor();

  const useAnthropic = provider === "anthropic" || (!provider && anthropicKey);
  if (useAnthropic) {
    if (!anthropicKey) throw new AiConfigError("AI_PROVIDER is anthropic but ANTHROPIC_API_KEY is empty in .env.");
    return new AnthropicClaimExtractor(anthropicKey, get("ANTHROPIC_MODEL"));
  }

  const useCompatible = provider === "openai-compatible" || (!provider && baseUrl && model);
  if (useCompatible) {
    if (!baseUrl || !model) throw new AiConfigError("openai-compatible needs both AI_BASE_URL and AI_MODEL in .env.");
    return new OpenAiCompatibleClaimExtractor({
      baseUrl,
      model,
      apiKey: get("AI_API_KEY"),
      maxInputChars: Number(get("AI_MAX_INPUT_CHARS")) || 20_000,
      timeoutMs: Number(get("AI_TIMEOUT_MS")) || 90_000,
      jsonMode: get("AI_JSON_MODE")?.toLowerCase() !== "false",
      reasoningEffort: get("AI_REASONING_EFFORT"),
      fallbackModels: (get("AI_FALLBACK_MODELS") ?? "").split(",").map((m) => m.trim()).filter(Boolean),
    });
  }
  return new RulesClaimExtractor();
}
