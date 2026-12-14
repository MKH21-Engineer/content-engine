/**
 * Reads the markdown that `renderMarkdown` writes (sections, paragraphs with footnote marks, a Sources list) into a
 * simple structure for the public pages. The page renders plain text from this structure, so nothing an author or an
 * AI wrote can inject markup, and published pages depend only on the stored text, never on the live claims.
 */

export interface PublishedParagraph {
  text: string;
  /** Source numbers cited at the end of the paragraph. */
  refs: number[];
}
export interface PublishedSection {
  heading: string;
  paragraphs: PublishedParagraph[];
}
export interface PublishedSource {
  n: number;
  label: string;
  /** Only http(s) links are kept. */
  url: string | null;
}
export interface PublishedDoc {
  sections: PublishedSection[];
  sources: PublishedSource[];
}

const SOURCE_LINE = /^\[\^(\d+)\]:\s+(.*)$/;
const TRAILING_REFS = /((?:\[\^\d+\])+)$/;

function parseSource(n: number, rest: string): PublishedSource {
  const m = /^(.*?)\.?\s+(https?:\/\/\S+)$/.exec(rest.trim());
  return m ? { n, label: m[1].trim(), url: m[2] } : { n, label: rest.trim(), url: null };
}

export function parseBody(markdown: string): PublishedDoc {
  const sections: PublishedSection[] = [];
  const sources: PublishedSource[] = [];
  let current: PublishedSection | null = null;
  let inSources = false;

  for (const chunk of markdown.replace(/\r\n/g, "\n").split(/\n{2,}/)) {
    const part = chunk.trim();
    if (!part) continue;

    if (part.startsWith("## ")) {
      const heading = part.slice(3).trim();
      inSources = heading === "Sources";
      if (!inSources) {
        current = { heading, paragraphs: [] };
        sections.push(current);
      }
      continue;
    }
    if (inSources || part.split("\n").every((l) => SOURCE_LINE.test(l))) {
      for (const line of part.split("\n")) {
        const m = SOURCE_LINE.exec(line);
        if (m) sources.push(parseSource(Number(m[1]), m[2]));
      }
      continue;
    }
    if (!current) {
      current = { heading: "", paragraphs: [] };
      sections.push(current);
    }
    const marks = TRAILING_REFS.exec(part);
    const refs = marks ? [...marks[1].matchAll(/\[\^(\d+)\]/g)].map((r) => Number(r[1])) : [];
    current.paragraphs.push({ text: (marks ? part.slice(0, marks.index) : part).trim(), refs });
  }
  return { sections, sources };
}

/** A short plain-text summary: the first paragraph, cut at a word boundary. */
export function excerptFrom(doc: PublishedDoc, max = 160): string {
  const first = doc.sections.flatMap((s) => s.paragraphs).find((p) => p.text.length > 0)?.text ?? "";
  const flat = first.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40)).replace(/[,;:.\s]+$/, "")}…`;
}
