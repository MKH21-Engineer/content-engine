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

/** The human-readable part of a provider's error body (handles {error:{message}} and [{error:{message}}]). */
function providerText(detail: string): string {
  try {
    const parsed = JSON.parse(detail) as unknown;
    const first = (Array.isArray(parsed) ? parsed[0] : parsed) as { error?: { message?: unknown } } | undefined;
    const m = first?.error?.message;
    if (typeof m === "string") return m.replace(/\s+/g, " ").trim().slice(0, 160);
  } catch {
    /* not JSON */
  }
  return detail.replace(/\s+/g, " ").trim().slice(0, 160);
}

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
    const t = providerText(err.detail);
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
        return { status: 429, message: `The AI provider's rate limit or free quota was reached${t ? ` (${t})` : ""}. Wait a while and try again.` };
      case 400:
        return { status: 502, message: `The AI provider rejected the request: ${t}` };
      default:
        return err.status >= 500
          ? {
              status: 502,
              message: `The AI provider is temporarily unavailable (${err.status}${t ? `: ${t}` : ""}). Try again shortly, or pick a lighter model in AI_MODEL.`,
            }
          : { status: 502, message: `The AI provider returned an error (${err.status}): ${t}` };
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

/**
 * True when an AI failure is temporary (busy, rate-limited, offline, timed out), so falling back to the
 * rules extractor is reasonable. False for problems the editor must fix: bad key, no credit, wrong model, bad settings.
 */
export function isTemporaryAiFailure(err: unknown): boolean {
  if (err instanceof AiProviderError) return err.status === 0 || err.status === 429 || err.status >= 500;
  if (err instanceof Anthropic.APIConnectionError) return true;
  if (err instanceof Anthropic.APIError) {
    if (/credit balance|purchase credits|billing/i.test(detail(err))) return false;
    return err.status === 429 || (typeof err.status === "number" && err.status >= 500);
  }
  return false;
}
