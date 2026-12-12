export class ArticleNotFoundError extends Error {
  constructor() {
    super("That article doesn't exist.");
  }
}
export class NoClaimsError extends Error {
  constructor() {
    super("This topic has no usable claims yet. Add a source with claims first. Claims from disputed or outdated sources aren't used.");
  }
}
export class NoOutlineError extends Error {
  constructor() {
    super("Write the outline first, then generate the draft.");
  }
}
export class ArticleLockedError extends Error {
  constructor() {
    super("This article is approved, published or archived, so it can't be changed. Send it back for changes first.");
  }
}
/** A human edit that isn't allowed (empty text, missing block, wrong state). The message is safe to show. */
export class EditError extends Error {}
/** The draft changed after the page was opened, so an edit by position could hit the wrong block. */
export class StaleDraftError extends Error {
  constructor() {
    super("This draft changed since you opened the page. Reload and try again.");
  }
}
/** The approval gate said no. `reasons` lists everything still in the way. */
export class ApprovalBlockedError extends Error {
  constructor(public reasons: string[]) {
    super(`Can't approve yet: ${reasons.join(" ")}`);
  }
}
