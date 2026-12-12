"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as review from "@/lib/articles/review";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema, verificationSchema } from "@/lib/validation";

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "");
const int = (fd: FormData, key: string) => {
  const n = Number(text(fd, key));
  return Number.isInteger(n) ? n : -1;
};
const kindOf = (fd: FormData) => {
  const k = text(fd, "kind");
  return k === "fact" || k === "voice" || k === "own" ? k : undefined;
};

/**
 * Runs one review action, then sends the editor back to the article page with either a notice (what went wrong,
 * in plain words) or a confirmation. Redirects happen outside the try block so they aren't swallowed.
 */
async function run(
  fd: FormData,
  work: (articleId: string, version: string) => Promise<unknown>,
  opts: { anchor?: string; done?: string } = {},
): Promise<never> {
  const id = idSchema.safeParse(text(fd, "articleId"));
  if (!id.success) redirect("/admin/articles");
  let query = "";
  try {
    await work(id.data, text(fd, "v"));
    if (opts.done) query = `?done=${encodeURIComponent(opts.done)}`;
  } catch (err) {
    const known = describeIntakeError(err);
    if (!known) console.error("[review]", err);
    query = `?notice=${encodeURIComponent(known?.message ?? "Something went wrong. Try again.")}`;
  }
  revalidatePath(`/admin/articles/${id.data}`);
  redirect(`/admin/articles/${id.data}${query}${opts.anchor ?? ""}`);
}

export async function saveBlockAction(fd: FormData): Promise<void> {
  const [si, bi] = [int(fd, "si"), int(fd, "bi")];
  await run(fd, (id, v) => review.saveBlock(id, v, si, bi, { text: text(fd, "text"), kind: kindOf(fd), cites: fd.getAll("cite").map(String) }), {
    anchor: `#s${si}b${bi}`,
  });
}

export async function deleteBlockAction(fd: FormData): Promise<void> {
  const si = int(fd, "si");
  await run(fd, (id, v) => review.removeBlock(id, v, si, int(fd, "bi")), { anchor: `#sec${si}` });
}

export async function moveBlockAction(fd: FormData): Promise<void> {
  const [si, bi] = [int(fd, "si"), int(fd, "bi")];
  const dir = text(fd, "dir") === "up" ? -1 : 1;
  await run(fd, (id, v) => review.shiftBlock(id, v, si, bi, dir), { anchor: `#s${si}b${Math.max(0, bi + dir)}` });
}

export async function addBlockAction(fd: FormData): Promise<void> {
  const si = int(fd, "si");
  await run(fd, (id, v) => review.insertBlock(id, v, si, kindOf(fd) ?? "own", text(fd, "text"), fd.getAll("cite").map(String)), { anchor: `#sec${si}` });
}

export async function renameSectionAction(fd: FormData): Promise<void> {
  const si = int(fd, "si");
  await run(fd, (id, v) => review.retitleSection(id, v, si, text(fd, "heading")), { anchor: `#sec${si}` });
}

export async function dismissNoteAction(fd: FormData): Promise<void> {
  const [si, bi] = [int(fd, "si"), int(fd, "bi")];
  await run(fd, (id, v) => review.dismissNote(id, v, si, bi), { anchor: `#s${si}b${bi}` });
}

export async function submitReviewAction(fd: FormData): Promise<void> {
  await run(fd, (id) => review.submitForReview(id), { anchor: "#review", done: "Submitted for review." });
}

export async function approveAction(fd: FormData): Promise<void> {
  await run(fd, (id) => review.approveArticle(id), { anchor: "#review", done: "Approved. Publishing comes in the next milestone." });
}

export async function requestChangesAction(fd: FormData): Promise<void> {
  await run(fd, (id) => review.requestChanges(id), { anchor: "#review", done: "Sent back for changes. You can edit it again." });
}

export async function setSensitiveAction(fd: FormData): Promise<void> {
  await run(fd, (id) => review.setSensitive(id, { requires: fd.get("requires") === "on", reviewed: fd.get("reviewed") === "on" }), { anchor: "#review" });
}

export async function setSourceVerificationAction(fd: FormData): Promise<void> {
  const sourceId = idSchema.safeParse(text(fd, "sourceId"));
  const status = verificationSchema.safeParse(text(fd, "status"));
  await run(
    fd,
    async () => {
      if (sourceId.success && status.success) await review.setSourceVerification(sourceId.data, status.data);
    },
    { anchor: "#review" },
  );
}
