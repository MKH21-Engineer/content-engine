import { NextResponse } from "next/server";
import { z } from "zod";
import { createArticle, listArticles } from "@/lib/articles/service";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema } from "@/lib/validation";
import { badRequest, problem, readJson } from "@/lib/http";

const createSchema = z.object({ topicId: z.uuid(), title: z.string().trim().min(3).max(200).optional() });

export async function GET(req: Request) {
  const topicId = idSchema.safeParse(new URL(req.url).searchParams.get("topicId"));
  return NextResponse.json({ articles: await listArticles(topicId.success ? topicId.data : undefined) });
}

export async function POST(req: Request) {
  const parsed = createSchema.safeParse(await readJson(req));
  if (!parsed.success) return badRequest(parsed.error);
  try {
    const article = await createArticle(parsed.data.topicId, parsed.data.title);
    return NextResponse.json({ article }, { status: 201 });
  } catch (err) {
    const known = describeIntakeError(err);
    return known ? problem(known.message, known.status) : problem("Something went wrong while creating the article.", 500);
  }
}
