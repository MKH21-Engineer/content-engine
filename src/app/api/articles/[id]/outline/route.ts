import { NextResponse } from "next/server";
import { generateOutline, saveOutline } from "@/lib/articles/service";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema } from "@/lib/validation";
import { badRequest, problem, readJson } from "@/lib/http";
import { ZodError } from "zod";

type Ctx = { params: Promise<{ id: string }> };

/** Ask the AI for an outline proposal (saved on the article). */
export async function POST(_req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return problem("That article doesn't exist.", 404);
  try {
    const { outline, model, notes } = await generateOutline(id.data);
    return NextResponse.json({ outline, model, notes });
  } catch (err) {
    const known = describeIntakeError(err);
    if (known) return problem(known.message, known.status);
    console.error("[outline] unexpected error", err);
    return problem("Something went wrong while writing the outline.", 500);
  }
}

/** Save an outline the human edited. */
export async function PUT(req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return problem("That article doesn't exist.", 404);
  try {
    return NextResponse.json({ outline: await saveOutline(id.data, await readJson(req)) });
  } catch (err) {
    if (err instanceof ZodError) return badRequest(err);
    const known = describeIntakeError(err);
    return known ? problem(known.message, known.status) : problem("Something went wrong.", 500);
  }
}
