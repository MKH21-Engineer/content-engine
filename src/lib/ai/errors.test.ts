import { describe, it, expect } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { describeAiError } from "./errors";
import { describeIntakeError } from "../intake/errors";

const api = (status: number, message: string) =>
  Anthropic.APIError.generate(
    status,
    { type: "error", error: { type: "x", message } },
    `${status} ${message}`,
    new Headers(),
  );

describe("describeAiError", () => {
  it("explains a rejected key", () => {
    const r = describeAiError(api(401, "invalid x-api-key"));
    expect(r?.message).toMatch(/ANTHROPIC_API_KEY/);
    expect(r?.status).toBe(502);
  });
  it("explains an empty balance (reported as 400)", () => {
    const r = describeAiError(api(400, "Your credit balance is too low to access the Anthropic API."));
    expect(r?.message).toMatch(/credit/i);
  });
  it("explains an unknown model", () => {
    expect(describeAiError(api(404, "model: nope"))?.message).toMatch(/ANTHROPIC_MODEL/);
  });
  it("passes rate limits through as 429", () => {
    expect(describeAiError(api(429, "slow down"))?.status).toBe(429);
  });
  it("handles overload and server errors", () => {
    expect(describeAiError(api(529, "overloaded"))?.message).toMatch(/temporarily unavailable/);
    expect(describeAiError(api(500, "oops"))?.message).toMatch(/temporarily unavailable/);
  });
  it("handles other bad requests with the detail", () => {
    expect(describeAiError(api(400, "max_tokens too large"))?.message).toMatch(/max_tokens too large/);
  });
  it("handles connection failures", () => {
    expect(describeAiError(new Anthropic.APIConnectionError({}))?.message).toMatch(/reach/);
  });
  it("ignores errors that aren't from Anthropic", () => {
    expect(describeAiError(new Error("boom"))).toBeNull();
  });
});

describe("describeIntakeError", () => {
  it("includes Anthropic failures", () => {
    expect(describeIntakeError(api(401, "invalid x-api-key"))?.message).toMatch(/API key/);
  });
  it("still returns null for unknown errors", () => {
    expect(describeIntakeError(new Error("boom"))).toBeNull();
  });
});
