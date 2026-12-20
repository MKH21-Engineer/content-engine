/** Umami answered with an error. Status 0 means no answer at all (network). */
export class UmamiError extends Error {
  constructor(public status: number, public detail: string) {
    super(`Umami error ${status}`);
  }
}
/** The Umami settings in .env are missing or malformed. The message is safe to show. */
export class UmamiConfigError extends Error {}
/** Umami returned the same numbers for every page, so it isn't filtering by page. */
export class UmamiFilterError extends Error {
  constructor() {
    super("Umami returned the same numbers for every page, so it isn't filtering by page. Check that your Umami version supports the path filter.");
  }
}

export function describeUmamiError(err: unknown): { status: number; message: string } | null {
  if (err instanceof UmamiConfigError) return { status: 409, message: err.message };
  if (err instanceof UmamiFilterError) return { status: 502, message: err.message };
  if (!(err instanceof UmamiError)) return null;
  switch (err.status) {
    case 0:
      return { status: 502, message: "Couldn't reach Umami. Check your internet connection and try again." };
    case 401:
    case 403:
      return { status: 502, message: "Umami rejected the login details. For your own Umami check UMAMI_USERNAME and UMAMI_PASSWORD in .env (the password you set on first login). For Umami Cloud check UMAMI_API_KEY." };
    case 404:
      return { status: 502, message: "Umami can't find that website. Check UMAMI_WEBSITE_ID in .env, and that UMAMI_API_URL points at the right Umami." };
    case 429:
      return { status: 429, message: "Umami's rate limit was reached (50 calls per 15 seconds). Wait a minute and sync again." };
    default:
      return err.status >= 500
        ? { status: 502, message: "Umami is temporarily unavailable. Try again shortly." }
        : { status: 502, message: `Umami returned an error (${err.status}).` };
  }
}

/** Worth retrying later: busy, rate-limited or unreachable. Wrong keys and missing websites are not. */
export const isTemporaryUmamiError = (err: unknown) => err instanceof UmamiError && (err.status === 0 || err.status === 429 || err.status >= 500);
