import { AiConfigError } from "./errors";
import type { OpenAiCompatibleConfig } from "./openai-compatible";

export type Env = Record<string, string | undefined>;

export type AiConfig =
  | { kind: "rules" }
  | { kind: "anthropic"; apiKey: string; model?: string }
  | { kind: "openai-compatible"; cfg: OpenAiCompatibleConfig };

/**
 * Reads the AI settings from .env:
 *   AI_PROVIDER=anthropic | openai-compatible | rules   (optional; auto-detected when empty)
 * Auto-detect: ANTHROPIC_API_KEY set -> anthropic; else AI_BASE_URL + AI_MODEL set -> openai-compatible;
 * otherwise "rules", the free extractor that needs no key (it can't write outlines or drafts).
 */
export function resolveAiConfig(env: Env = process.env): AiConfig {
  const get = (k: string) => env[k]?.trim() || undefined;
  const provider = get("AI_PROVIDER")?.toLowerCase();
  const anthropicKey = get("ANTHROPIC_API_KEY");
  const baseUrl = get("AI_BASE_URL");
  const model = get("AI_MODEL");

  if (provider && !["anthropic", "openai-compatible", "rules", "none"].includes(provider)) {
    throw new AiConfigError(`AI_PROVIDER "${provider}" isn't recognised. Use anthropic, openai-compatible or rules.`);
  }
  if (provider === "rules" || provider === "none") return { kind: "rules" };

  const useAnthropic = provider === "anthropic" || (!provider && anthropicKey);
  if (useAnthropic) {
    if (!anthropicKey) throw new AiConfigError("AI_PROVIDER is anthropic but ANTHROPIC_API_KEY is empty in .env.");
    return { kind: "anthropic", apiKey: anthropicKey, model: get("ANTHROPIC_MODEL") };
  }

  const useCompatible = provider === "openai-compatible" || (!provider && baseUrl && model);
  if (useCompatible) {
    if (!baseUrl || !model) throw new AiConfigError("openai-compatible needs both AI_BASE_URL and AI_MODEL in .env.");
    return {
      kind: "openai-compatible",
      cfg: {
        baseUrl,
        model,
        apiKey: get("AI_API_KEY"),
        maxInputChars: Number(get("AI_MAX_INPUT_CHARS")) || 20_000,
        timeoutMs: Number(get("AI_TIMEOUT_MS")) || 90_000,
        jsonMode: get("AI_JSON_MODE")?.toLowerCase() !== "false",
        reasoningEffort: get("AI_REASONING_EFFORT"),
        fallbackModels: (get("AI_FALLBACK_MODELS") ?? "").split(",").map((m) => m.trim()).filter(Boolean),
      },
    };
  }
  return { kind: "rules" };
}
