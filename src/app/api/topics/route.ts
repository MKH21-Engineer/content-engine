import { NextResponse } from "next/server";
import { desc, eq, and, type SQL } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { topics } from "@/lib/db/schema";
import { createTopicSchema, pillarSchema, topicStatusSchema } from "@/lib/validation";
import { badRequest, readJson } from "@/lib/http";

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const conditions: SQL[] = [];
  const status = topicStatusSchema.safeParse(params.get("status"));
  if (status.success) conditions.push(eq(topics.status, status.data));
  const pillar = pillarSchema.safeParse(params.get("pillar"));
  if (pillar.success) conditions.push(eq(topics.pillar, pillar.data));
  const rows = await db.select().from(topics).where(conditions.length ? and(...conditions) : undefined).orderBy(desc(topics.priority), desc(topics.createdAt));
  return NextResponse.json({ topics: rows });
}

export async function POST(req: Request) {
  const parsed = createTopicSchema.safeParse(await readJson(req));
  if (!parsed.success) return badRequest(parsed.error);
  const [topic] = await db.insert(topics).values(parsed.data).returning();
  return NextResponse.json({ topic }, { status: 201 });
}
