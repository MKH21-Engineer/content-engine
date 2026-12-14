import { NextResponse } from "next/server";
import { cancelJob } from "@/lib/publishing/service";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema } from "@/lib/validation";
import { problem } from "@/lib/http";

type Ctx = { params: Promise<{ jobId: string }> };

export async function POST(_req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).jobId);
  if (!id.success) return problem("That publishing job doesn't exist.", 404);
  try {
    return NextResponse.json({ ok: true, result: (await cancelJob(id.data)) ?? null });
  } catch (err) {
    const known = describeIntakeError(err);
    if (known) return problem(known.message, known.status);
    console.error("[publishing] unexpected error", err);
    return problem("Something went wrong.", 500);
  }
}
