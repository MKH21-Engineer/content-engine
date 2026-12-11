import { NextResponse } from "next/server";
import { generateDraft } from "@/lib/articles/service";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema } from "@/lib/validation";
import { problem } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

/** Ask the AI for a draft proposal from the saved outline. Replaces the current draft (the old one stays in revisions). */
export async function POST(_req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return problem("That article doesn't exist.", 404);
  try {
    const { analysis, model, notes } = await generateDraft(id.data);
    return NextResponse.json({ model, notes, analysis });
  } catch (err) {
    const known = describeIntakeError(err);
    if (known) return problem(known.message, known.status);
    console.error("[draft] unexpected error", err);
    return problem("Something went wrong while writing the draft.", 500);
  }
}
