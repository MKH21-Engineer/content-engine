import { NextResponse } from "next/server";
import { approveArticle } from "@/lib/articles/review";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema } from "@/lib/validation";
import { problem } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

/** Approves only if every guardrail passes; otherwise 409 with the reasons. */
export async function POST(_req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return problem("That article doesn't exist.", 404);
  try {
    return NextResponse.json({ ok: true, ...((await approveArticle(id.data), {})) });
  } catch (err) {
    const known = describeIntakeError(err);
    if (known) return problem(known.message, known.status);
    console.error("[approve] unexpected error", err);
    return problem("Something went wrong.", 500);
  }
}
