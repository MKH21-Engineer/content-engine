// Pure guardrail logic: no DB or network access, so it is trivially testable.
// These rules are the structural version of the editorial guardrails in the PRD (§5).

export type ArticleStatus =
  | "draft" | "in_review" | "changes_requested" | "approved" | "published" | "archived";

export interface ArticleGateInput {
  status: ArticleStatus;
  factualUncertaintyFlag: boolean;
  requiresSensitiveReview: boolean;
  sensitiveReviewCompleted: boolean;
  /** Claims in the article that have no linked Source (computed by the caller). */
  unsourcedClaimCount: number;
  /** Cited sources the editor hasn't marked Verified yet. */
  unverifiedSourceCount?: number;
  /** "Your turn" prompts still waiting for the author's own experience. */
  openPlaceholderCount?: number;
  /** Blocks the AI fact-check flagged as overstated or unsupported that the editor hasn't resolved or dismissed. */
  qaConcernCount?: number;
}

export type GateResult = { ok: true } | { ok: false; reasons: string[] };

const ALLOWED: Record<ArticleStatus, ArticleStatus[]> = {
  draft: ["in_review", "archived"],
  in_review: ["changes_requested", "approved", "archived"],
  changes_requested: ["in_review", "archived"],
  approved: ["published", "changes_requested", "archived"],
  published: ["archived", "changes_requested"],
  archived: [],
};

export function canTransition(from: ArticleStatus, to: ArticleStatus): boolean {
  return ALLOWED[from].includes(to);
}

function blockers(a: ArticleGateInput): string[] {
  const reasons: string[] = [];
  if (a.factualUncertaintyFlag) reasons.push("Unresolved factual uncertainty flag.");
  if (a.unsourcedClaimCount > 0) reasons.push(`${a.unsourcedClaimCount} block(s) aren't backed by a usable source (uncited, a removed or disputed source, or numbers the source doesn't contain).`);
  if ((a.unverifiedSourceCount ?? 0) > 0) reasons.push(`${a.unverifiedSourceCount} cited source(s) are still unverified.`);
  if ((a.qaConcernCount ?? 0) > 0) reasons.push(`${a.qaConcernCount} block(s) flagged by the AI fact-check are unresolved.`);
  if ((a.openPlaceholderCount ?? 0) > 0) reasons.push(`${a.openPlaceholderCount} "your turn" prompt(s) still need the author's own words.`);
  if (a.requiresSensitiveReview && !a.sensitiveReviewCompleted)
    reasons.push("Sensitive-claim review has not been completed.");
  return reasons;
}

/** Human approval gate: only from in_review, and only with no blockers. */
export function canApprove(a: ArticleGateInput): GateResult {
  const reasons: string[] = [];
  if (!canTransition(a.status, "approved")) reasons.push(`Cannot approve from status "${a.status}".`);
  reasons.push(...blockers(a));
  return reasons.length ? { ok: false, reasons } : { ok: true };
}

/** Publish gate re-checks blockers: flags can change after approval. */
export function canPublish(a: ArticleGateInput): GateResult {
  const reasons: string[] = [];
  if (a.status !== "approved") reasons.push(`Only approved articles can be published (status: "${a.status}").`);
  reasons.push(...blockers(a));
  return reasons.length ? { ok: false, reasons } : { ok: true };
}
