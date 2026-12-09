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
