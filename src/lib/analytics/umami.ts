import { UmamiConfigError, UmamiError } from "./errors";

export interface UmamiConfig {
  /** Umami Cloud: https://api.umami.is/v1. Your own Umami: http://localhost:3001/api (note the /api). */
  apiUrl: string;
  websiteId: string;
  /** Umami Cloud (paid plan): an API key. */
  apiKey?: string;
  /** Your own Umami: the login. The client signs in and uses the token it gets back. */
  username?: string;
  password?: string;
  /** Wait between retries of a temporary failure (doubles each time). Default 1000 ms. */
  retryDelayMs?: number;
  /** Minimum gap between requests. Umami Cloud allows 50 calls per 15 s; 400 ms keeps well under that. Default 400 ms. */
  minIntervalMs?: number;
}

export interface PageStats {
  pageviews: number;
  visitors: number;
  visits: number;
  bounces: number;
  /** Total seconds spent by all visits. */
  totalTime: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ATTEMPTS = 3;
const MAX_WAIT_MS = 20_000;

/**
 * Reads the Umami settings from .env. Throws a plain-language UmamiConfigError when they're missing or malformed.
 * Two ways in: UMAMI_API_KEY (Umami Cloud, paid plan) or UMAMI_USERNAME + UMAMI_PASSWORD + UMAMI_API_URL (your own Umami).
 */
export function umamiConfigFromEnv(env: Record<string, string | undefined> = process.env): UmamiConfig {
  const apiKey = env.UMAMI_API_KEY?.trim();
  const username = env.UMAMI_USERNAME?.trim();
  const password = env.UMAMI_PASSWORD;
  const websiteId = env.UMAMI_WEBSITE_ID?.trim();
  const apiUrl = env.UMAMI_API_URL?.trim().replace(/\/+$/, "");

  if (!websiteId || (!apiKey && !(username && password))) {
    throw new UmamiConfigError(
      "Analytics isn't set up. Add UMAMI_WEBSITE_ID and your Umami login (UMAMI_USERNAME, UMAMI_PASSWORD and UMAMI_API_URL) or an Umami Cloud API key (UMAMI_API_KEY) to .env, then restart the dev server.",
    );
  }
  if (!UUID.test(websiteId)) {
    throw new UmamiConfigError("UMAMI_WEBSITE_ID doesn't look right. It's the long id (like 0b1c...-....) shown on your website's settings page in Umami.");
  }
  if (apiKey) return { apiUrl: apiUrl || "https://api.umami.is/v1", apiKey, websiteId };
  if (!apiUrl) {
    throw new UmamiConfigError("Add UMAMI_API_URL to .env: the address of your Umami with /api on the end, for example http://localhost:3001/api.");
  }
  return { apiUrl, username, password, websiteId };
}

const num = (v: unknown): number => {
  if (typeof v === "number") return v;
  const value = (v as { value?: unknown } | null)?.value; // older versions answer { value, prev }
  return typeof value === "number" ? value : 0;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Minimal Umami client: summary stats for a time range, optionally for one page path.
 * Handles both documented ways of sending the API key, the rate limit, and temporary errors.
 */
export class UmamiClient {
  private auth: "key-header" | "bearer" = "key-header";
  /** Login mode: the token from the last sign-in. */
  private token: string | null = null;
  private lastRequest = 0;

  constructor(private cfg: UmamiConfig, private fetchImpl: typeof fetch = fetch) {}

  private get loginMode() {
    return !this.cfg.apiKey;
  }

  /** Signs in to your own Umami and keeps the token. A wrong password counts as "rejected" (401). */
  private async login(): Promise<void> {
    const { apiUrl, username, password } = this.cfg;
    let res: Response;
    try {
      res = await this.fetchImpl(`${apiUrl}/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new UmamiError(0, "network");
    }
    if (!res.ok) throw new UmamiError(res.status === 400 || res.status === 403 ? 401 : res.status, (await res.text().catch(() => "")).slice(0, 200));
    const data = (await res.json().catch(() => null)) as { token?: unknown } | null;
    if (typeof data?.token !== "string" || !data.token) throw new UmamiError(res.status, "The login response had no token");
    this.token = data.token;
  }

  private authHeaders(): Record<string, string> {
    if (this.loginMode) return { authorization: `Bearer ${this.token}` };
    return this.auth === "key-header" ? { "x-umami-api-key": this.cfg.apiKey! } : { authorization: `Bearer ${this.cfg.apiKey}` };
  }

  async stats(range: { startAt: number; endAt: number }, path?: string): Promise<PageStats> {
    const { apiUrl, websiteId, retryDelayMs = 1000, minIntervalMs = 400 } = this.cfg;
    const params = new URLSearchParams({ startAt: String(range.startAt), endAt: String(range.endAt) });
    if (path) {
      params.set("path", path);
      params.set("url", path); // older versions call the filter "url"
    }
    const url = `${apiUrl}/websites/${websiteId}/stats?${params}`;

    let triedOtherAuth = false;
    for (let attempt = 1; ; attempt++) {
      const gap = this.lastRequest + minIntervalMs - Date.now();
      if (gap > 0) await sleep(gap);
      this.lastRequest = Date.now();

      if (this.loginMode && !this.token) await this.login();

      let res: Response;
      try {
        res = await this.fetchImpl(url, { headers: { accept: "application/json", ...this.authHeaders() }, signal: AbortSignal.timeout(20_000) });
      } catch {
        if (attempt >= MAX_ATTEMPTS) throw new UmamiError(0, "network");
        await sleep(retryDelayMs * 2 ** (attempt - 1));
        continue;
      }

      if (res.ok) {
        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!data || typeof data !== "object") throw new UmamiError(res.status, "Unreadable response");
        return { pageviews: num(data.pageviews), visitors: num(data.visitors), visits: num(data.visits), bounces: num(data.bounces), totalTime: num(data.totaltime ?? data.totalTime) };
      }

      if (res.status === 401 && !triedOtherAuth) {
        triedOtherAuth = true;
        if (this.loginMode) this.token = null; // the token may have expired: sign in again once
        else this.auth = this.auth === "key-header" ? "bearer" : "key-header"; // Umami Cloud documents two header styles; try the other once
        continue;
      }
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      const temporary = res.status === 429 || res.status >= 500;
      if (!temporary || attempt >= MAX_ATTEMPTS) throw new UmamiError(res.status, detail);
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, MAX_WAIT_MS) : Math.min(retryDelayMs * 2 ** (attempt - 1), MAX_WAIT_MS));
    }
  }
}
