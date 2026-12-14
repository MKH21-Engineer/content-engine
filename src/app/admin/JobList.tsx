import Link from "next/link";
import { isOverdue } from "@/lib/publishing/service";
import type { publishingJobs } from "@/lib/db/schema";
import { formatUtc } from "@/lib/site";
import { cancelJobAction, retryJobAction } from "./publish-actions";

type Job = typeof publishingJobs.$inferSelect;
const CHIP: Record<Job["status"], string> = {
  success: "chip verify-verified", failed: "chip status-rejected", pending: "chip", retrying: "chip verify-disputed", cancelled: "chip",
};
const LABEL: Record<Job["status"], string> = {
  success: "Published", failed: "Failed", pending: "Waiting", retrying: "Retrying", cancelled: "Cancelled",
};

/** The publication log: every attempt, what happened and why, with cancel and retry where they make sense. */
export function JobList({ rows, returnTo, showArticle }: { rows: { job: Job; title: string; slug: string }[]; returnTo: string; showArticle?: boolean }) {
  return (
    <ul className="jobs">
      {rows.map(({ job, title }) => (
        <li key={job.id}>
          <p>
            <span className={CHIP[job.status]}>{LABEL[job.status]}</span>{" "}
            {showArticle && <Link href={`/admin/articles/${job.articleId}`}>{title}</Link>}{" "}
            <span className="muted small">
              {job.status === "pending" || job.status === "retrying" ? `scheduled for ${formatUtc(job.scheduledTime)}` : job.attemptedAt ? `ran ${formatUtc(job.attemptedAt)}` : `scheduled for ${formatUtc(job.scheduledTime)}`}
              {job.attempts > 0 ? `, ${job.attempts} attempt${job.attempts === 1 ? "" : "s"}` : ""}
            </span>
          </p>
          {job.errorLog && <p className={job.status === "failed" || job.status === "retrying" ? "issue" : "muted small"}>{job.errorLog}</p>}
          {isOverdue(job) && (
            <p className="issue">This job is overdue. Scheduled jobs only run while the worker is running: open another terminal in the project folder and run <code>npm run worker</code>.</p>
          )}
          <div className="row-actions">
            {(job.status === "pending" || job.status === "retrying") && (
              <form action={cancelJobAction}><input type="hidden" name="jobId" value={job.id} /><input type="hidden" name="returnTo" value={returnTo} /><button type="submit" className="link danger">Cancel</button></form>
            )}
            {job.status === "failed" && (
              <form action={retryJobAction}><input type="hidden" name="jobId" value={job.id} /><input type="hidden" name="returnTo" value={returnTo} /><button type="submit" className="link">Retry now</button></form>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
