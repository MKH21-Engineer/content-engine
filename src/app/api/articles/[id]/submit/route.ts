import { NextResponse } from "next/server";
import { submitForReview } from "@/lib/articles/review";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema } from "@/lib/validation";
import { problem } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

/** Moves a draft to review. */
export async function POST(_req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return problem("That article doesn't exist.", 404);
  try {
    return NextResponse.json({ ok: true, ...((await submitForReview(id.data), {})) });
  } catch (err) {
    const known = describeIntakeError(err);
    if (known) return problem(known.message, known.status);
    console.error("[submit] unexpected error", err);
    return problem("Something went wrong.", 500);
  }
}
