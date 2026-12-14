import type { JobWithMetadata, PgBoss } from "pg-boss";
import { runPublishingJob } from "../publishing/service";
import { QUEUES } from "./boss";

/**
 * Registers the queue handlers. Used by the worker process (`npm run worker`) and by tests.
 * A temporary error (database hiccup) is rethrown so the queue retries; the job row shows "retrying".
 * On the last retry the job is marked failed instead.
 */
export async function registerWorkers(boss: PgBoss, opts: { pollingIntervalSeconds?: number } = {}) {
  await boss.work<{ publishingJobId: string }>(
    QUEUES.publishArticle,
    { includeMetadata: true, pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2 },
    async (jobs) => {
      const job = jobs[0] as JobWithMetadata<{ publishingJobId: string }>; // includeMetadata adds retryCount and retryLimit
      const final = job.retryCount >= job.retryLimit;
      const result = await runPublishingJob(job.data.publishingJobId, { final });
      console.log(`[worker] publish job ${job.data.publishingJobId}: ${result.outcome}${result.outcome === "failed" ? ` (${result.reasons.join(" ")})` : ""}`);
    },
  );

  await boss.work(QUEUES.syncAnalytics, async () => {
    // Later milestone: pull analytics snapshots.
    console.log("[worker] sync-analytics (not built yet)");
  });
}
