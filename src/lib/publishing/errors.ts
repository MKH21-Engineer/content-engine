/** The publish gate said no. `reasons` lists everything still in the way. */
export class PublishBlockedError extends Error {
  constructor(public reasons: string[]) {
    super(`Can't publish yet: ${reasons.join(" ")}`);
  }
}
export class PublishJobNotFoundError extends Error {
  constructor() {
    super("That publishing job doesn't exist.");
  }
}
