import Anthropic from "@anthropic-ai/sdk";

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
