import Anthropic from "@anthropic-ai/sdk";
import type { Candidate } from "../extract/claims";
import { resolveAiConfig, type Env } from "./config";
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

/** Picks the claim extractor from .env (see resolveAiConfig). Needs no key in "rules" mode. */
export function getClaimExtractor(env: Env = process.env): ClaimExtractor {
  const config = resolveAiConfig(env);
  switch (config.kind) {
    case "anthropic":
      return new AnthropicClaimExtractor(config.apiKey, config.model);
    case "openai-compatible":
      return new OpenAiCompatibleClaimExtractor(config.cfg);
    default:
      return new RulesClaimExtractor();
  }
}
