"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { EditError } from "@/lib/articles/errors";
import { describeIntakeError } from "@/lib/intake/errors";
import { cancelJob, publishArticle, retryJob } from "@/lib/publishing/service";
import { formatUtc } from "@/lib/site";
import { idSchema } from "@/lib/validation";
import { runAction } from "./run-action";

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "");

/** Publish now (mode "now") or schedule (mode "schedule", needs a date and time). */
export async function publishAction(fd: FormData): Promise<void> {
  await runAction(
    fd,
    async (id) => {
      const schedule = text(fd, "mode") === "schedule";
      const raw = text(fd, "scheduledAt").trim();
      if (schedule && !raw) throw new EditError("Pick a date and time to schedule, or choose Publish now.");
      const out = await publishArticle(id, {
        author: text(fd, "author"),
        aiDisclosure: text(fd, "aiDisclosure"),
        seoDescription: text(fd, "seoDescription"),
        scheduledAt: schedule ? new Date(raw) : null,
      });
      if (out.scheduled) return `Scheduled for ${formatUtc(out.job.scheduledTime)}. Scheduled jobs run only while "npm run worker" is running.`;
      if (out.result?.outcome === "published") return "Published. It's live on the site.";
      throw new EditError(out.result?.outcome === "failed" ? out.result.reasons.join(" ") : "Publishing didn't finish. See the job log.");
    },
    { anchor: "#publish" },
  );
}

/** Cancel or retry a job from the article page or the Publishing page. `returnTo` must stay inside /admin. */
async function jobAction(fd: FormData, work: (jobId: string) => Promise<unknown>, done: string): Promise<void> {
  const jobId = idSchema.safeParse(text(fd, "jobId"));
  const requested = text(fd, "returnTo");
  const base = /^\/admin\/[A-Za-z0-9/_-]*$/.test(requested) ? requested : "/admin/publishing";
  let query = "";
  try {
    if (!jobId.success) throw new EditError("That publishing job doesn't exist.");
    const result = await work(jobId.data);
    const failed = result && typeof result === "object" && "outcome" in result && result.outcome === "failed";
    query = failed ? `?notice=${encodeURIComponent("The retry failed. See the job log for the reason.")}` : `?done=${encodeURIComponent(done)}`;
  } catch (err) {
    const known = describeIntakeError(err);
    if (!known) console.error("[publishing]", err);
    query = `?notice=${encodeURIComponent(known?.message ?? "Something went wrong. Try again.")}`;
  }
  revalidatePath("/admin/publishing");
  revalidatePath(base);
  redirect(`${base}${query}`);
}

export async function cancelJobAction(fd: FormData): Promise<void> {
  await jobAction(fd, cancelJob, "Cancelled. Nothing will be published for that job.");
}

export async function retryJobAction(fd: FormData): Promise<void> {
  await jobAction(fd, retryJob, "Published. It's live on the site.");
}
