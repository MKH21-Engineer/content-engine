import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { topics } from "@/lib/db/schema";
import { idSchema, updateTopicSchema } from "@/lib/validation";
import { badRequest, problem, readJson } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return problem("Topic not found.", 404);
  const parsed = updateTopicSchema.safeParse(await readJson(req));
  if (!parsed.success) return badRequest(parsed.error);
  if (Object.keys(parsed.data).length === 0) return problem("Nothing to update.", 400);
  const [topic] = await db.update(topics).set(parsed.data).where(eq(topics.id, id.data)).returning();
  return topic ? NextResponse.json({ topic }) : problem("Topic not found.", 404);
}
