import * as cheerio from "cheerio";

export interface ParsedPage {
  title: string | null;
  publisher: string | null;
  /** ISO date (YYYY-MM-DD) when the page declares one. */
  publishedDate: string | null;
  text: string;
  truncated: boolean;
}

const MAX_TEXT_CHARS = 60_000;
const MIN_TEXT_CHARS = 400;

export class UnreadablePageError extends Error {}

function toIsoDate(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function jsonLdDate($: cheerio.CheerioAPI): string | null {
  let found: string | null = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (found) return;
    try {
      const data = JSON.parse($(el).contents().text());
      const queue: unknown[] = Array.isArray(data) ? [...data] : [data];
      while (queue.length && !found) {
        const node = queue.shift() as Record<string, unknown> | undefined;
        if (!node || typeof node !== "object") continue;
        found = toIsoDate(node.datePublished);
        if (Array.isArray(node["@graph"])) queue.push(...(node["@graph"] as unknown[]));
      }
    } catch { /* ignore malformed JSON-LD */ }
  });
  return found;
}

export function parsePage(html: string, url: string): ParsedPage {
  const $ = cheerio.load(html);
  const meta = (sel: string) => $(sel).attr("content")?.trim() || null;

  const title =
    meta('meta[property="og:title"]') ?? meta('meta[name="twitter:title"]') ?? ($("title").first().text().trim() || null);
  const publisher = meta('meta[property="og:site_name"]') ?? meta('meta[name="application-name"]') ?? new URL(url).hostname.replace(/^www\./, "");
  const publishedDate =
    toIsoDate(meta('meta[property="article:published_time"]')) ??
    toIsoDate(meta('meta[name="date"]')) ??
    jsonLdDate($) ??
    toIsoDate($("article time[datetime], main time[datetime], time[datetime]").first().attr("datetime"));

  $("script, style, noscript, nav, header, footer, aside, form, svg, iframe, button, [aria-hidden='true']").remove();
  const root = $("article").first().length ? $("article").first() : $("main").first().length ? $("main").first() : $("body");

  const blocks: string[] = [];
  root.find("h1, h2, h3, h4, h5, h6, p, li, blockquote, pre, td, th, figcaption, dd, dt").each((_, el) => {
    // Skip containers whose text is already captured by a nested block element.
    if ($(el).find("p, li, blockquote, pre, td, th").length) return;
    const t = $(el).text().replace(/\s+/g, " ").trim();
    if (t) blocks.push(t);
  });
  let text = blocks.join("\n");
  if (text.length < MIN_TEXT_CHARS) {
    throw new UnreadablePageError(
      "Couldn't read enough text from that page. It may need JavaScript, a login, or be behind a paywall. You can still save the link and add claims by hand.",
    );
  }
  const truncated = text.length > MAX_TEXT_CHARS;
  if (truncated) text = text.slice(0, MAX_TEXT_CHARS);
  return { title, publisher, publishedDate, text, truncated };
}
