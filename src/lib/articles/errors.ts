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
    super("This article is approved, published or archived, so it can't be regenerated. Send it back for changes first.");
  }
}
