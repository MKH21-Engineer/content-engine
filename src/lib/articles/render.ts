import type { DraftSectionData } from "../db/schema";
import type { TopicClaim } from "./claim-keys";

/**
 * Renders a draft as markdown. Sources are numbered footnotes in order of first citation:
 * "Sentence.[^1]" with a "Sources" list at the end. "Your turn" prompts become visible blockquotes
 * so an unfinished draft can't be mistaken for a finished one.
 */
export function renderMarkdown(sections: DraftSectionData[], byKey: Map<string, TopicClaim>): string {
  const sourceNumbers = new Map<string, number>();
  const sourceOrder: TopicClaim[] = [];
  const numberFor = (c: TopicClaim) => {
    let n = sourceNumbers.get(c.sourceId);
    if (!n) {
      n = sourceOrder.length + 1;
      sourceNumbers.set(c.sourceId, n);
      sourceOrder.push(c);
    }
    return n;
  };

  const parts: string[] = [];
  for (const section of sections) {
    parts.push(`## ${section.heading}`);
    for (const block of section.blocks) {
      if (block.kind === "experience") {
        parts.push(`> **Your turn:** ${block.text}`);
        continue;
      }
      const marks =
        block.kind === "fact"
          ? [...new Set(block.cites.map((k) => byKey.get(k)).filter((c): c is TopicClaim => !!c).map(numberFor))]
              .sort((a, b) => a - b)
              .map((n) => `[^${n}]`)
              .join("")
          : "";
      parts.push(`${block.text}${marks}`);
    }
  }

  if (sourceOrder.length > 0) {
    parts.push("## Sources");
    parts.push(
      sourceOrder
        .map((c, i) => {
          const meta = [c.publisher, c.publishedDate].filter(Boolean).join(", ");
          return `[^${i + 1}]: ${c.sourceTitle}${meta ? ` (${meta})` : ""}. ${c.url}`;
        })
        .join("\n"),
    );
  }
  return parts.join("\n\n") + "\n";
}
