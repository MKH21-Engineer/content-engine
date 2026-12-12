import { describe, it, expect } from "vitest";
import { canApprove, canPublish, canTransition, type ArticleGateInput } from "./article-state";

const clean: ArticleGateInput = {
  status: "in_review",
  factualUncertaintyFlag: false,
  requiresSensitiveReview: false,
  sensitiveReviewCompleted: false,
  unsourcedClaimCount: 0,
};

describe("canApprove", () => {
  it("allows a clean in_review article", () => {
    expect(canApprove(clean)).toEqual({ ok: true });
  });
  it("blocks on factual uncertainty", () => {
    const r = canApprove({ ...clean, factualUncertaintyFlag: true });
    expect(r.ok).toBe(false);
  });
  it("blocks on unsourced claims", () => {
    expect(canApprove({ ...clean, unsourcedClaimCount: 2 }).ok).toBe(false);
  });
  it("blocks sensitive articles until review is completed", () => {
    expect(canApprove({ ...clean, requiresSensitiveReview: true }).ok).toBe(false);
    expect(canApprove({ ...clean, requiresSensitiveReview: true, sensitiveReviewCompleted: true }).ok).toBe(true);
  });
  it("cannot approve straight from draft", () => {
    expect(canApprove({ ...clean, status: "draft" }).ok).toBe(false);
  });
});

describe("extra gate inputs", () => {
  it("blocks approval while cited sources are unverified", () => {
    const r = canApprove({ ...clean, unverifiedSourceCount: 2 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons.join(" ")).toMatch(/unverified/);
  });
  it("blocks approval while 'your turn' prompts are open", () => {
    expect(canApprove({ ...clean, openPlaceholderCount: 1 }).ok).toBe(false);
  });
  it("blocks approval while AI fact-check concerns are unresolved", () => {
    const r = canApprove({ ...clean, qaConcernCount: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons.join(" ")).toMatch(/fact-check/);
  });
  it("treats the new inputs as optional", () => {
    expect(canApprove({ ...clean, unverifiedSourceCount: 0, openPlaceholderCount: 0 }).ok).toBe(true);
  });
  it("applies to publishing too", () => {
    expect(canPublish({ ...clean, status: "approved", unverifiedSourceCount: 1 }).ok).toBe(false);
  });
});

describe("canPublish", () => {
  const approved: ArticleGateInput = { ...clean, status: "approved" };
  it("allows an approved, clean article", () => {
    expect(canPublish(approved)).toEqual({ ok: true });
  });
  it("blocks unapproved articles", () => {
    expect(canPublish({ ...approved, status: "in_review" }).ok).toBe(false);
  });
  it("re-checks flags set after approval", () => {
    expect(canPublish({ ...approved, factualUncertaintyFlag: true }).ok).toBe(false);
  });
});

describe("canTransition", () => {
  it("never leaves archived", () => {
    expect(canTransition("archived", "draft")).toBe(false);
  });
  it("cannot skip review", () => {
    expect(canTransition("draft", "published")).toBe(false);
  });
});
