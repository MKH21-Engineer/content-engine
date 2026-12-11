import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import { resolveAiConfig, type Env } from "./config";
import { AiConfigError, AiOutputError } from "./errors";
import { OpenAiCompatibleClient } from "./openai-compatible";

export interface GenerateRequest<T> {
  system: string;
  user: string;
  /** Validates the model's answer. Anything that doesn't match is rejected (AiOutputError). */
  schema: z.ZodType<T>;
  /** The same shape as JSON Schema, used for forced tool calls with Anthropic. */
  jsonSchema: Anthropic.Tool["input_schema"];
  maxTokens?: number;
}

export interface JsonGenerator {
  readonly name: "anthropic" | "openai-compatible";
  /** Returns validated data plus the model that actually answered (after any fallback). */
  generate<T>(req: GenerateRequest<T>): Promise<{ data: T; model: string }>;
}

const JSON_ONLY = `

Respond with ONLY one JSON object in exactly the shape described above, with no markdown fences and no commentary.`;

export class AnthropicJsonGenerator implements JsonGenerator {
  readonly name = "anthropic" as const;
  private client: Anthropic;
  constructor(apiKey: string, private model = "claude-sonnet-5-5") {
    this.client = new Anthropic({ apiKey });
  }

  async generate<T>({ system, user, schema, jsonSchema, maxTokens }: GenerateRequest<T>) {
    const message = await this.client.messages.create({
      model: this.model,
      max_tokens: maxTokens ?? 4096,
      system,
      tools: [{ name: "submit", description: "Submit the finished result.", input_schema: jsonSchema }],
      tool_choice: { type: "tool", name: "submit" },
      messages: [{ role: "user", content: user }],
    });
    const block = message.content.find((b) => b.type === "tool_use");
    if (!block || block.type !== "tool_use") throw new AiOutputError();
    const parsed = schema.safeParse(block.input);
    if (!parsed.success) throw new AiOutputError();
    return { data: parsed.data, model: message.model };
  }
}

export class OpenAiCompatibleJsonGenerator implements JsonGenerator {
  readonly name = "openai-compatible" as const;
  constructor(private client: OpenAiCompatibleClient) {}

  async generate<T>({ system, user, schema, maxTokens }: GenerateRequest<T>) {
    const { json, model } = await this.client.chatJson(system + JSON_ONLY, user, { maxTokens });
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new AiOutputError();
    return { data: parsed.data, model };
  }
}

/** Outlines and drafts need a real AI model; the free "rules" mode can't write. */
export function getJsonGenerator(env: Env = process.env): JsonGenerator {
  const config = resolveAiConfig(env);
  switch (config.kind) {
    case "anthropic":
      return new AnthropicJsonGenerator(config.apiKey, config.model);
    case "openai-compatible":
      return new OpenAiCompatibleJsonGenerator(new OpenAiCompatibleClient(config.cfg));
    default:
      throw new AiConfigError(
        "Outlines and drafts need an AI model. In .env set AI_PROVIDER=openai-compatible (for example Gemini's free tier) or AI_PROVIDER=anthropic, then restart the dev server.",
      );
  }
}
