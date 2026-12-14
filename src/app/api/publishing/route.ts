import { NextResponse } from "next/server";
import { listJobs } from "@/lib/publishing/service";
import { idSchema } from "@/lib/validation";

/** The publication log, newest first. Optional ?articleId= filter. */
export async function GET(req: Request) {
  const articleId = idSchema.safeParse(new URL(req.url).searchParams.get("articleId"));
  const rows = await listJobs({ articleId: articleId.success ? articleId.data : undefined });
  return NextResponse.json({ jobs: rows.map((r) => ({ ...r.job, title: r.title, slug: r.slug })) });
}
