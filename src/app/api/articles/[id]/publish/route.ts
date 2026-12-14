import { NextResponse } from "next/server";
import { z } from "zod";
import { publishArticle } from "@/lib/publishing/service";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema } from "@/lib/validation";
import { badRequest, problem, readJson } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  author: z.string().max(120).optional(),
  aiDisclosure: z.string().max(500).optional(),
  seoDescription: z.string().max(300).optional(),
  /** ISO date-time. Leave out to publish now. */
  scheduledAt: z.iso.datetime({ offset: true }).optional(),
});

/** Publishes an approved article now, or schedules it. The guardrails run again; a 409 lists what is in the way. */
export async function POST(req: Request, { params }: Ctx) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) return problem("That article doesn't exist.", 404);
  const body = bodySchema.safeParse((await readJson(req)) ?? {});
  if (!body.success) return badRequest(body.error);
  try {
    const { scheduledAt, ...rest } = body.data;
    const out = await publishArticle(id.data, { ...rest, scheduledAt: scheduledAt ? new Date(scheduledAt) : null });
    if (out.result?.outcome === "failed") return problem(out.result.reasons.join(" "), 409);
    return NextResponse.json({ ok: true, scheduled: out.scheduled, job: out.job }, { status: out.scheduled ? 202 : 200 });
  } catch (err) {
    const known = describeIntakeError(err);
    if (known) return problem(known.message, known.status);
    console.error("[publish] unexpected error", err);
    return problem("Something went wrong while publishing.", 500);
  }
}
