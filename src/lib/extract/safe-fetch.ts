import dns from "node:dns";
import { Agent, fetch } from "undici";
import { assertPublicHttpUrl, isPrivateIp, UnsafeUrlError } from "./url-guard";

const MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 12_000;

/**
 * DNS lookup that refuses private addresses at connect time. Validating here (not just before the
 * request) closes the DNS-rebinding gap between "check" and "connect".
 */
const guardedLookup = ((hostname: string, options: dns.LookupOptions, callback: (...args: unknown[]) => void) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = addresses as dns.LookupAddress[];
    if (list.length === 0 || list.some((a) => isPrivateIp(a.address))) {
      return callback(new UnsafeUrlError("That address resolves to a private network, so it was blocked."));
    }
    if (options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}) as never;

const agent = new Agent({ connect: { lookup: guardedLookup } });

export interface FetchedPage {
  finalUrl: string;
  html: string;
}

export class FetchError extends Error {}

function decode(bytes: Uint8Array, contentType: string): string {
  const charset = /charset=([^;]+)/i.exec(contentType)?.[1]?.trim().replace(/['"]/g, "") ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export async function safeFetchHtml(input: string): Promise<FetchedPage> {
  let url = assertPublicHttpUrl(input);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res;
    try {
      res = await fetch(url, {
        dispatcher: agent,
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          "user-agent": "ContentEngineResearchBot/0.1 (single-page fetch requested by a human editor)",
          accept: "text/html,application/xhtml+xml;q=0.9",
        },
      });
    } catch (err) {
      const cause = (err as { cause?: unknown }).cause;
      if (cause instanceof UnsafeUrlError) throw cause;
      if ((err as Error).name === "TimeoutError") throw new FetchError("The site took too long to respond.");
      throw new FetchError("Couldn't reach that site.");
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) throw new FetchError("The site sent a redirect without a destination.");
      url = assertPublicHttpUrl(new URL(location, url).toString()); // re-validate every hop
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new FetchError(`The site returned an error (HTTP ${res.status}).`);
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      await res.body?.cancel();
      throw new FetchError("That link isn't a web page (PDFs and other files aren't supported yet).");
    }

    const reader = res.body?.getReader();
    if (!reader) throw new FetchError("The page was empty.");
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        throw new FetchError("The page is too large to read (over 2 MB).");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength; }
    return { finalUrl: url.toString(), html: decode(bytes, contentType) };
  }
  throw new FetchError("Too many redirects.");
}
