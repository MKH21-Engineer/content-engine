import type { DraftSectionData } from "../db/schema";
import { EditError } from "./errors";

/** Pure edit operations on a draft. Each returns a new array and never mutates its input. */

export type EditableKind = "fact" | "voice" | "own";
const MAX_TEXT = 1500;
const MAX_CITES = 10;

const clone = (s: DraftSectionData[]) => structuredClone(s);

function blockAt(sections: DraftSectionData[], si: number, bi: number) {
  const block = sections[si]?.blocks[bi];
  if (!block) throw new EditError("That block no longer exists. Reload the page.");
  return block;
}

function cleanText(text: string): string {
  const t = text.trim();
  if (!t) throw new EditError("The text can't be empty.");
  if (t.length > MAX_TEXT) throw new EditError(`Keep each block under ${MAX_TEXT} characters.`);
  return t;
}

const cleanCites = (cites: string[]) => [...new Set(cites.map((k) => k.trim()).filter(Boolean))].slice(0, MAX_CITES);

/**
 * Changes a block's text, kind and citations. Editing clears any AI fact-check note (the text changed).
 * Writing into an open "your turn" prompt turns it into the author's own words.
 */
export function updateBlock(
  sections: DraftSectionData[],
  si: number,
  bi: number,
  patch: { text: string; kind?: EditableKind; cites?: string[] },
): DraftSectionData[] {
  const next = clone(sections);
  const block = blockAt(next, si, bi);
  const text = cleanText(patch.text);
  if (block.kind === "experience") {
    next[si].blocks[bi] = { kind: "own", text, cites: [] };
    return next;
  }
  const kind: EditableKind = patch.kind ?? block.kind;
  next[si].blocks[bi] = { kind, text, cites: kind === "fact" ? cleanCites(patch.cites ?? block.cites) : [] };
  return next;
}

/** Deletes a block; a section left with no blocks is removed too. */
export function deleteBlock(sections: DraftSectionData[], si: number, bi: number): DraftSectionData[] {
  const next = clone(sections);
  blockAt(next, si, bi);
  next[si].blocks.splice(bi, 1);
  if (next[si].blocks.length === 0) next.splice(si, 1);
  return next;
}

/** Adds a block at the end of a section. */
export function addBlock(
  sections: DraftSectionData[],
  si: number,
  kind: EditableKind,
  text: string,
  cites: string[] = [],
): DraftSectionData[] {
  const next = clone(sections);
  if (!next[si]) throw new EditError("That section no longer exists. Reload the page.");
  next[si].blocks.push({ kind, text: cleanText(text), cites: kind === "fact" ? cleanCites(cites) : [] });
  return next;
}

/** Moves a block one place up (-1) or down (1) within its section. At the edge it does nothing. */
export function moveBlock(sections: DraftSectionData[], si: number, bi: number, dir: -1 | 1): DraftSectionData[] {
  const next = clone(sections);
  blockAt(next, si, bi);
  const target = bi + dir;
  const blocks = next[si].blocks;
  if (target < 0 || target >= blocks.length) return next;
  [blocks[bi], blocks[target]] = [blocks[target], blocks[bi]];
  return next;
}

export function renameSection(sections: DraftSectionData[], si: number, heading: string): DraftSectionData[] {
  const next = clone(sections);
  if (!next[si]) throw new EditError("That section no longer exists. Reload the page.");
  const h = heading.trim();
  if (!h) throw new EditError("The heading can't be empty.");
  if (h.length > 200) throw new EditError("Keep headings under 200 characters.");
  next[si].heading = h;
  return next;
}

/** The editor checked an AI fact-check note and accepts the block as it stands. */
export function dismissQa(sections: DraftSectionData[], si: number, bi: number): DraftSectionData[] {
  const next = clone(sections);
  const block = blockAt(next, si, bi);
  if (block.qa) block.qa = { ...block.qa, dismissed: true };
  return next;
}
