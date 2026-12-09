import { describe, it, expect } from "vitest";
import { parsePage, UnreadablePageError } from "./page";

const filler = "Motion curves control how an element accelerates and decelerates, which shapes how natural it feels. ".repeat(6);

const html = `<!doctype html><html><head>
<title>Fallback title</title>
<meta property="og:title" content="Easing in practice">
<meta property="og:site_name" content="Motion Notes">
<script type="application/ld+json">{"@graph":[{"@type":"Article","datePublished":"2025-03-03T10:00:00Z"}]}</script>
</head><body>
<nav><a href="/">Home</a> Navigation junk</nav>
<article><h1>Easing in practice</h1><p>${filler}</p><ul><li>Ease-out feels responsive.</li></ul>
<script>var tracking = 1;</script></article>
<footer>Copyright footer junk</footer></body></html>`;

describe("parsePage", () => {
  it("reads metadata and main article text, skipping chrome", () => {
    const p = parsePage(html, "https://www.example.com/post");
    expect(p.title).toBe("Easing in practice");
    expect(p.publisher).toBe("Motion Notes");
    expect(p.publishedDate).toBe("2025-03-03");
    expect(p.text).toContain("Ease-out feels responsive.");
    expect(p.text).not.toContain("Navigation junk");
    expect(p.text).not.toContain("footer junk");
    expect(p.text).not.toContain("tracking");
    expect(p.truncated).toBe(false);
  });

  it("falls back to hostname for publisher and <title> for title", () => {
    const p = parsePage(`<html><head><title>Plain</title></head><body><main><p>${filler}</p></main></body></html>`, "https://www.example.org/a");
    expect(p.title).toBe("Plain");
    expect(p.publisher).toBe("example.org");
    expect(p.publishedDate).toBeNull();
  });

  it("rejects pages with too little readable text", () => {
    expect(() => parsePage("<html><body><div id='root'></div></body></html>", "https://example.com")).toThrow(UnreadablePageError);
  });
});
