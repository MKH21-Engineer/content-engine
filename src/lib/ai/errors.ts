import Anthropic from "@anthropic-ai/sdk";

/** Raised for HTTP/network failures from OpenAI-compatible providers (status 0 = no response). */
export class AiProviderError extends Error {
  constructor(public status: number, public detail: string) {
    super(`AI provider error ${status}`);
  }
}
/** The provider answered, but not with usable JSON. */
export class AiOutputError extends Error {}
/** The AI settings in .env are incomplete or contradictory. */
export class AiConfigError extends Error {}

export interface AiErrorInfo {
  status: number;
  message: string;
}

function detail(err: InstanceType<typeof Anthropic.APIError>): string {
  const body = err.error as { error?: { message?: unknown } } | undefined;
  const m = body?.error?.message;
  return typeof m === "string" ? m : err.message;
}

/**
 * Turns Anthropic API failures into plain-language messages for the editor.
 * Returns null for anything that isn't an Anthropic API error.
 * Statuses describe our response: 502 = upstream/config problem, 429 = rate limited.
 */
export function describeAiError(err: unknown): AiErrorInfo | null {
  if (err instanceof AiConfigError) return { status: 500, message: err.message };
  if (err instanceof AiOutputError) {
    return { status: 502, message: "The AI model's answer couldn't be read. Try again, or switch to a more capable model (AI_MODEL)." };
  }
  if (err instanceof AiProviderError) {
    const d = err.detail.slice(0, 200);
    switch (err.status) {
      case 0:
        return err.detail === "timeout"
          ? { status: 502, message: "The AI provider took too long to answer. Try again, or use a faster model." }
          : { status: 502, message: "Couldn't reach the AI provider. Check AI_BASE_URL and your connection (for a local model, check that it is running)." };
      case 401:
      case 403:
        return { status: 502, message: "The AI provider rejected the API key. Check AI_API_KEY in .env, then restart the dev server." };
      case 404:
        return { status: 502, message: "The AI provider doesn't recognise the model or address. Check AI_MODEL and AI_BASE_URL in .env." };
      case 413:
        return { status: 502, message: "That page was too long for this model. Lower AI_MAX_INPUT_CHARS in .env and try again." };
      case 429:
        return { status: 429, message: "The AI provider's rate limit or free quota was reached. Wait a while and try again." };
      case 400:
        return { status: 502, message: `The AI provider rejected the request: ${d}` };
      default:
        return err.status >= 500
          ? { status: 502, message: "The AI provider is temporarily unavailable. Try again shortly." }
          : { status: 502, message: `The AI provider returned an error (${err.status}): ${d}` };
    }
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return { status: 502, message: "Couldn't reach the Anthropic API. Check your internet connection and try again." };
  }
  if (!(err instanceof Anthropic.APIError)) return null;

  const text = detail(err);
  if (err.status === 402 || /credit balance|purchase credits|billing/i.test(text)) {
    return {
      status: 502,
      message: "Your Anthropic account has no usable credit. Add credits in Claude Console under Billing, then try again.",
    };
  }
  switch (err.status) {
    case 401:
      return {
        status: 502,
        message: "Anthropic rejected the API key. Check ANTHROPIC_API_KEY in your .env file (no quotes or spaces), then restart the dev server.",
      };
    case 403:
      return {
        status: 502,
        message: "This API key isn't allowed to use that model. Check the key's workspace and permissions in Claude Console.",
      };
    case 404:
      return {
        status: 502,
        message: "Anthropic doesn't recognise that model for your account. Check ANTHROPIC_MODEL in .env, or remove the line to use the default.",
      };
    case 429:
      return { status: 429, message: "Anthropic's rate limit was reached. Wait a minute and try again." };
    case 400:
      return { status: 502, message: `Anthropic rejected the request: ${text.slice(0, 200)}` };
    default:
      if (typeof err.status === "number" && err.status >= 500) {
        return { status: 502, message: "Anthropic is temporarily unavailable. Try again shortly." };
      }
      return { status: 502, message: `The Anthropic API returned an error (${err.status ?? "unknown"}).` };
  }
}
