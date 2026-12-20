import { describe, expect, it, vi } from "vitest";
import { UmamiConfigError, UmamiError, describeUmamiError, isTemporaryUmamiError } from "./errors";
import { UmamiClient, umamiConfigFromEnv } from "./umami";

const ID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
const cfg = { apiUrl: "https://api.umami.is/v1", apiKey: "secret-key", websiteId: ID, retryDelayMs: 0, minIntervalMs: 0 };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const range = { startAt: 1_700_000_000_000, endAt: 1_700_600_000_000 };

describe("umamiConfigFromEnv", () => {
  it("reads the settings, trims, and defaults to Umami Cloud", () => {
    const c = umamiConfigFromEnv({ UMAMI_API_KEY: " key ", UMAMI_WEBSITE_ID: ` ${ID} ` });
    expect(c).toEqual({ apiUrl: "https://api.umami.is/v1", apiKey: "key", websiteId: ID });
    expect(umamiConfigFromEnv({ UMAMI_API_KEY: "k", UMAMI_WEBSITE_ID: ID, UMAMI_API_URL: "https://api.umami.is/v1/eu/" }).apiUrl).toBe("https://api.umami.is/v1/eu");
  });
  it("explains missing or malformed settings", () => {
    expect(() => umamiConfigFromEnv({})).toThrow(/Analytics isn't set up/);
    expect(() => umamiConfigFromEnv({ UMAMI_WEBSITE_ID: ID, UMAMI_USERNAME: "admin" })).toThrow(/Analytics isn't set up/); // a username without a password isn't enough
    expect(() => umamiConfigFromEnv({ UMAMI_API_KEY: "k", UMAMI_WEBSITE_ID: "not-an-id" })).toThrow(UmamiConfigError);
  });
});

describe("umamiConfigFromEnv for your own Umami", () => {
  const own = { UMAMI_WEBSITE_ID: ID, UMAMI_USERNAME: "admin", UMAMI_PASSWORD: "p@ss word", UMAMI_API_URL: "http://localhost:3001/api/" };
  it("reads the login and the address", () => {
    expect(umamiConfigFromEnv(own)).toEqual({ apiUrl: "http://localhost:3001/api", username: "admin", password: "p@ss word", websiteId: ID });
  });
  it("needs the address, because there's no sensible default", () => {
    expect(() => umamiConfigFromEnv({ ...own, UMAMI_API_URL: undefined })).toThrow(/Add UMAMI_API_URL/);
  });
  it("prefers a Cloud API key when both are set", () => {
    expect(umamiConfigFromEnv({ ...own, UMAMI_API_KEY: "k" })).toMatchObject({ apiKey: "k" });
  });
});

describe("UmamiClient.stats", () => {
  it("asks for the right URL, with the page filter, and sends the key", async () => {
    const f = vi.fn(async () => json({ pageviews: 12, visitors: 7, visits: 9, bounces: 3, totaltime: 540 }));
    const out = await new UmamiClient(cfg, f as never).stats(range, "/blog/easing curves");
    expect(out).toEqual({ pageviews: 12, visitors: 7, visits: 9, bounces: 3, totalTime: 540 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    const u = new URL(url);
    expect(u.pathname).toBe(`/v1/websites/${ID}/stats`);
    expect(u.searchParams.get("startAt")).toBe(String(range.startAt));
    expect(u.searchParams.get("endAt")).toBe(String(range.endAt));
    expect(u.searchParams.get("path")).toBe("/blog/easing curves");
    expect(u.searchParams.get("url")).toBe("/blog/easing curves");
    expect((init.headers as Record<string, string>)["x-umami-api-key"]).toBe("secret-key");
  });
  it("omits the filter for site-wide numbers", async () => {
    const f = vi.fn(async () => json({}));
    await new UmamiClient(cfg, f as never).stats(range);
    expect(new URL((f.mock.calls[0] as unknown as [string])[0]).searchParams.has("path")).toBe(false);
  });
  it("understands both response shapes", async () => {
    const old = vi.fn(async () => json({ pageviews: { value: 5, prev: 1 }, visitors: { value: 4, prev: 0 }, visits: { value: 4 }, bounces: { value: 1 }, totaltime: { value: 90 } }));
    expect(await new UmamiClient(cfg, old as never).stats(range)).toEqual({ pageviews: 5, visitors: 4, visits: 4, bounces: 1, totalTime: 90 });
    const empty = vi.fn(async () => json({}));
    expect(await new UmamiClient(cfg, empty as never).stats(range)).toEqual({ pageviews: 0, visitors: 0, visits: 0, bounces: 0, totalTime: 0 });
  });
  it("tries the other documented auth header once when the first is rejected, and remembers what worked", async () => {
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      const h = init!.headers as Record<string, string>;
      return h.authorization === "Bearer secret-key" ? json({ pageviews: 1 }) : json({ error: "unauthorized" }, 401);
    });
    const client = new UmamiClient(cfg, f as never);
    expect((await client.stats(range)).pageviews).toBe(1);
    expect(f).toHaveBeenCalledTimes(2);
    await client.stats(range);
    expect(f).toHaveBeenCalledTimes(3); // straight to Bearer the second time
  });
  it("gives up on a key rejected both ways", async () => {
    const f = vi.fn(async () => json({}, 401));
    const err = await new UmamiClient(cfg, f as never).stats(range).catch((e) => e);
    expect(err).toBeInstanceOf(UmamiError);
    expect(f).toHaveBeenCalledTimes(2);
    expect(describeUmamiError(err)?.message).toMatch(/rejected the login details/);
  });
  it("retries rate limits and server errors, then gives up with a clear error", async () => {
    const f = vi.fn().mockResolvedValueOnce(json({}, 429, { "retry-after": "0" })).mockResolvedValueOnce(json({}, 503)).mockResolvedValue(json({ pageviews: 2 }));
    expect((await new UmamiClient(cfg, f as never).stats(range)).pageviews).toBe(2);
    expect(f).toHaveBeenCalledTimes(3);

    const always = vi.fn(async () => json({}, 429));
    const err = await new UmamiClient(cfg, always as never).stats(range).catch((e) => e);
    expect(always).toHaveBeenCalledTimes(3);
    expect(describeUmamiError(err)).toMatchObject({ status: 429 });
  });
  it("does not retry a missing website, and retries dropped connections", async () => {
    const notFound = vi.fn(async () => json({}, 404));
    const err = await new UmamiClient(cfg, notFound as never).stats(range).catch((e) => e);
    expect(notFound).toHaveBeenCalledTimes(1);
    expect(describeUmamiError(err)?.message).toMatch(/UMAMI_WEBSITE_ID/);
    expect(isTemporaryUmamiError(err)).toBe(false);

    const down = vi.fn(async () => { throw new TypeError("fetch failed"); });
    const net = await new UmamiClient(cfg, down as never).stats(range).catch((e) => e);
    expect(down).toHaveBeenCalledTimes(3);
    expect(describeUmamiError(net)?.message).toMatch(/Couldn't reach Umami/);
    expect(isTemporaryUmamiError(net)).toBe(true);
  });
  it("paces requests", async () => {
    const f = vi.fn(async () => json({}));
    const client = new UmamiClient({ ...cfg, minIntervalMs: 60 }, f as never);
    const t0 = Date.now();
    await client.stats(range);
    await client.stats(range);
    await client.stats(range);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(110);
  });
});

describe("UmamiClient with your own Umami (login)", () => {
  const login = { apiUrl: "http://localhost:3001/api", websiteId: ID, username: "admin", password: "pw", retryDelayMs: 0, minIntervalMs: 0 };
  /** A tiny fake Umami: signs in once per good password and hands out numbered tokens. */
  function fakeUmami(opts: { expireFirstToken?: boolean; goodPassword?: string } = {}) {
    let logins = 0;
    let stale: string | null = null;
    const calls: string[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/auth/login")) {
        calls.push("login");
        const body = JSON.parse(init!.body as string);
        if (body.password !== (opts.goodPassword ?? "pw")) return json({ error: "Unauthorized" }, 401);
        logins++;
        if (opts.expireFirstToken && logins === 1) stale = "token-1";
        return json({ token: `token-${logins}`, user: { username: body.username } });
      }
      calls.push("stats");
      const auth = (init!.headers as Record<string, string>).authorization;
      if (auth === `Bearer ${stale}`) return json({ error: "expired" }, 401);
      return auth?.startsWith("Bearer token-") ? json({ pageviews: 8, visitors: 5, visits: 6, bounces: 2, totaltime: 300 }) : json({}, 401);
    });
    return { f, calls, logins: () => logins };
  }

  it("signs in once, then reuses the token", async () => {
    const fake = fakeUmami();
    const client = new UmamiClient(login, fake.f as never);
    expect((await client.stats(range)).pageviews).toBe(8);
    await client.stats(range);
    await client.stats(range, "/blog/x");
    expect(fake.calls).toEqual(["login", "stats", "stats", "stats"]);
    const [url, init] = fake.f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:3001/api/auth/login");
    expect(JSON.parse(init.body as string)).toEqual({ username: "admin", password: "pw" });
    const statsUrl = (fake.f.mock.calls[1] as unknown as [string])[0];
    expect(statsUrl.startsWith(`http://localhost:3001/api/websites/${ID}/stats?`)).toBe(true);
    expect(((fake.f.mock.calls[1] as unknown as [string, RequestInit])[1].headers as Record<string, string>).authorization).toBe("Bearer token-1");
    expect(((fake.f.mock.calls[1] as unknown as [string, RequestInit])[1].headers as Record<string, string>)["x-umami-api-key"]).toBeUndefined();
  });
  it("signs in again once when the token has expired", async () => {
    const fake = fakeUmami({ expireFirstToken: true });
    expect((await new UmamiClient(login, fake.f as never).stats(range)).pageviews).toBe(8);
    expect(fake.calls).toEqual(["login", "stats", "login", "stats"]);
    expect(fake.logins()).toBe(2);
  });
  it("reports a wrong password as rejected login details", async () => {
    const fake = fakeUmami({ goodPassword: "something-else" });
    const err = await new UmamiClient(login, fake.f as never).stats(range).catch((e) => e);
    expect(err).toBeInstanceOf(UmamiError);
    expect(err.status).toBe(401);
    expect(describeUmamiError(err)?.message).toMatch(/UMAMI_USERNAME and UMAMI_PASSWORD/);
    expect(fake.calls).toEqual(["login"]); // never reached the stats
  });
  it("reports an unreachable Umami, and a login answer without a token", async () => {
    const down = vi.fn(async () => { throw new TypeError("fetch failed"); });
    const net = await new UmamiClient(login, down as never).stats(range).catch((e) => e);
    expect(describeUmamiError(net)?.message).toMatch(/Couldn't reach Umami/);
    expect(isTemporaryUmamiError(net)).toBe(true);

    const noToken = vi.fn(async () => json({ ok: true }));
    const err = await new UmamiClient(login, noToken as never).stats(range).catch((e) => e);
    expect(err).toBeInstanceOf(UmamiError);
    expect(err.detail).toMatch(/no token/);
  });
});
