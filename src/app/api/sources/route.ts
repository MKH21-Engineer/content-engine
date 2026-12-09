import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { sources } from "@/lib/db/schema";
import { createSourceSchema, idSchema } from "@/lib/validation";
import { addSource } from "@/lib/intake/add-source";
import { describeIntakeError } from "@/lib/intake/errors";
import { badRequest, problem, readJson } from "@/lib/http";

export async function GET(req: Request) {
  const topicId = idSchema.safeParse(new URL(req.url).searchParams.get("topicId"));
  const rows = await db
    .select()
    .from(sources)
    .where(topicId.success ? eq(sources.topicId, topicId.data) : undefined)
    .orderBy(desc(sources.addedAt));
  return NextResponse.json({ sources: rows });
}

export async function POST(req: Request) {
  const parsed = createSourceSchema.safeParse(await readJson(req));
  if (!parsed.success) return badRequest(parsed.error);
  try {
    const { source, notes } = await addSource(parsed.data);
    return NextResponse.json({ source, notes }, { status: 201 });
  } catch (err) {
    const known = describeIntakeError(err);
    if (known) return problem(known.message, known.status);
    console.error("[sources] unexpected error", err);
    return problem("Something went wrong while adding that source.", 500);
  }
}
