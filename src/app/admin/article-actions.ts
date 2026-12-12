"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { generateDraft, generateOutline, createArticle, saveOutline } from "@/lib/articles/service";
import { runFactCheck } from "@/lib/articles/review";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema } from "@/lib/validation";
import type { FormState } from "./actions";

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "");

function failure(err: unknown, label: string): FormState {
  const known = describeIntakeError(err);
  if (known) return { ok: false, message: known.message };
  console.error(`[${label}]`, err);
  return { ok: false, message: `Something went wrong while ${label}. Try again.` };
}

export async function createArticleAction(fd: FormData): Promise<void> {
  const topicId = idSchema.safeParse(text(fd, "topicId"));
  if (!topicId.success) return;
  const article = await createArticle(topicId.data);
  revalidatePath(`/admin/topics/${topicId.data}`);
  redirect(`/admin/articles/${article.id}`);
}

export async function generateOutlineAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = idSchema.safeParse(text(fd, "articleId"));
  if (!id.success) return { ok: false, message: "That article doesn't exist." };
  try {
    const { notes } = await generateOutline(id.data);
    revalidatePath(`/admin/articles/${id.data}`);
    return { ok: true, message: "Outline ready.", notes };
  } catch (err) {
    return failure(err, "writing the outline");
  }
}

export async function generateDraftAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = idSchema.safeParse(text(fd, "articleId"));
  if (!id.success) return { ok: false, message: "That article doesn't exist." };
  try {
    const { notes } = await generateDraft(id.data);
    revalidatePath(`/admin/articles/${id.data}`);
    return { ok: true, message: "Draft ready.", notes };
  } catch (err) {
    return failure(err, "writing the draft");
  }
}

export async function generateQaAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const id = idSchema.safeParse(text(fd, "articleId"));
  if (!id.success) return { ok: false, message: "That article doesn't exist." };
  try {
    const { notes, concerns } = await runFactCheck(id.data);
    revalidatePath(`/admin/articles/${id.data}`);
    return { ok: concerns === 0, message: concerns === 0 ? "Fact-check done." : "Fact-check done: some blocks need a look.", notes };
  } catch (err) {
    return failure(err, "running the fact-check");
  }
}

/** Saves the outline form: title, angle, and per-section heading, purpose, experience prompt, and a remove checkbox. */
export async function saveOutlineAction(fd: FormData): Promise<void> {
  const id = idSchema.safeParse(text(fd, "articleId"));
  if (!id.success) return;
  const count = Number(text(fd, "sectionCount")) || 0;
  const sections = Array.from({ length: count }, (_, i) => ({
    heading: text(fd, `heading_${i}`).trim(),
    purpose: text(fd, `purpose_${i}`).trim(),
    claimKeys: text(fd, `keys_${i}`).split(",").map((k) => k.trim()).filter(Boolean),
    experiencePrompt: text(fd, `prompt_${i}`).trim() || undefined,
    remove: fd.get(`remove_${i}`) === "on",
  }))
    .filter((s) => !s.remove && s.heading)
    .map(({ remove: _remove, ...s }) => s);
  try {
    await saveOutline(id.data, { title: text(fd, "title").trim(), angle: text(fd, "angle").trim(), sections });
  } catch {
    redirect(`/admin/articles/${id.data}?error=outline`);
  }
  revalidatePath(`/admin/articles/${id.data}`);
  redirect(`/admin/articles/${id.data}`);
}
