import { NextResponse } from "next/server";
import { getArticleView } from "@/lib/articles/service";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema } from "@/lib/validation";
import { problem } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return problem("That article doesn't exist.", 404);
  try {
    const { article, claims, analysis } = await getArticleView(id.data);
    return NextResponse.json({ article, claims, analysis });
  } catch (err) {
    const known = describeIntakeError(err);
    return known ? problem(known.message, known.status) : problem("Something went wrong.", 500);
  }
}
