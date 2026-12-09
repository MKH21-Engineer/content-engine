"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db/client";
import { sources, topics } from "@/lib/db/schema";
import { addSource } from "@/lib/intake/add-source";
import { describeIntakeError } from "@/lib/intake/errors";
import { createTopicSchema, idSchema, topicStatusSchema, updateSourceSchema } from "@/lib/validation";

export type FormState = { ok: boolean; message: string; notes?: string[] } | null;

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "");

export async function createTopicAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const parsed = createTopicSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  const [topic] = await db.insert(topics).values(parsed.data).returning({ id: topics.id });
  revalidatePath("/admin/topics");
  redirect(`/admin/topics/${topic.id}`);
}

export async function updateTopicStatusAction(fd: FormData): Promise<void> {
  const id = idSchema.safeParse(text(fd, "topicId"));
  const status = topicStatusSchema.safeParse(text(fd, "status"));
  if (!id.success || !status.success) return;
  await db.update(topics).set({ status: status.data }).where(eq(topics.id, id.data));
  revalidatePath(`/admin/topics/${id.data}`);
  revalidatePath("/admin/topics");
}

export async function addSourceAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const topicId = idSchema.safeParse(text(fd, "topicId"));
  if (!topicId.success) return { ok: false, message: "That topic doesn't exist." };
  const url = text(fd, "url").trim();
  if (!url) return { ok: false, message: "Paste a link to add." };
  try {
    const { notes } = await addSource({ topicId: topicId.data, url, fetch: fd.get("linkOnly") !== "on" });
    revalidatePath(`/admin/topics/${topicId.data}`);
    revalidatePath("/admin/topics");
    return { ok: true, message: "Source added.", notes };
  } catch (err) {
    const known = describeIntakeError(err);
    if (known) return { ok: false, message: known.message };
    console.error("[addSourceAction]", err);
    return { ok: false, message: "Something went wrong while adding that source. Try again, or save the link only." };
  }
}

export async function updateSourceAction(fd: FormData): Promise<void> {
  const id = idSchema.safeParse(text(fd, "sourceId"));
  const topicId = text(fd, "topicId");
  if (!id.success) return;
  const parsed = updateSourceSchema.safeParse({
    title: text(fd, "title"),
    publisher: text(fd, "publisher"),
    publishedDate: text(fd, "publishedDate") || null,
    sourceType: text(fd, "sourceType") || undefined,
    verificationStatus: text(fd, "verificationStatus") || undefined,
  });
  if (!parsed.success) return;
  await db.update(sources).set(parsed.data).where(eq(sources.id, id.data));
  revalidatePath(`/admin/topics/${topicId}`);
}

async function loadClaims(sourceId: string) {
  const [row] = await db.select({ claims: sources.extractedClaims }).from(sources).where(eq(sources.id, sourceId)).limit(1);
  return row?.claims ?? null;
}

export async function removeClaimAction(fd: FormData): Promise<void> {
  const id = idSchema.safeParse(text(fd, "sourceId"));
  const index = Number(text(fd, "index"));
  if (!id.success || !Number.isInteger(index)) return;
  const claims = await loadClaims(id.data);
  if (!claims) return;
  await db.update(sources).set({ extractedClaims: claims.filter((_, i) => i !== index) }).where(eq(sources.id, id.data));
  revalidatePath(`/admin/topics/${text(fd, "topicId")}`);
}

export async function addClaimAction(fd: FormData): Promise<void> {
  const id = idSchema.safeParse(text(fd, "sourceId"));
  const claim = text(fd, "claim").trim().slice(0, 600);
  const quote = text(fd, "quote").trim().slice(0, 300);
  if (!id.success || !claim) return;
  const claims = await loadClaims(id.data);
  if (!claims) return;
  await db.update(sources).set({ extractedClaims: [...claims, quote ? { claim, quote } : { claim }] }).where(eq(sources.id, id.data));
  revalidatePath(`/admin/topics/${text(fd, "topicId")}`);
}

export async function deleteSourceAction(fd: FormData): Promise<void> {
  const id = idSchema.safeParse(text(fd, "sourceId"));
  const topicId = text(fd, "topicId");
  if (!id.success) return;
  try {
    await db.delete(sources).where(and(eq(sources.id, id.data)));
  } catch (err) {
    if ((err as { cause?: { code?: string } }).cause?.code === "23503") redirect(`/admin/topics/${topicId}?error=cited`);
    throw err;
  }
  revalidatePath(`/admin/topics/${topicId}`);
  revalidatePath("/admin/topics");
}
