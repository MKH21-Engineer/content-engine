import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { sources } from "@/lib/db/schema";
import { idSchema, updateSourceSchema } from "@/lib/validation";
import { badRequest, problem, readJson } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return problem("Source not found.", 404);
  const parsed = updateSourceSchema.safeParse(await readJson(req));
  if (!parsed.success) return badRequest(parsed.error);
  if (Object.keys(parsed.data).length === 0) return problem("Nothing to update.", 400);
  const [source] = await db.update(sources).set(parsed.data).where(eq(sources.id, id.data)).returning();
  return source ? NextResponse.json({ source }) : problem("Source not found.", 404);
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return problem("Source not found.", 404);
  try {
    const [row] = await db.delete(sources).where(eq(sources.id, id.data)).returning({ id: sources.id });
    return row ? NextResponse.json({ ok: true }) : problem("Source not found.", 404);
  } catch (err) {
    // article_sources.source_id is ON DELETE RESTRICT: a source cited by an article can't be removed.
    if ((err as { cause?: { code?: string } }).cause?.code === "23503")
      return problem("This source is cited by an article, so it can't be deleted.", 409);
    throw err;
  }
}
