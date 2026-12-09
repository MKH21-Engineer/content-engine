import { getBoss, QUEUES } from "../lib/jobs/boss";

async function main() {
  const boss = await getBoss();

  await boss.work<{ publishingJobId: string }>(QUEUES.publishArticle, async ([job]) => {
    // M4: re-check canPublish(), mark article published, update publishing_jobs row.
    console.log("[worker] publish-article", job.data);
  });

  await boss.work(QUEUES.syncAnalytics, async () => {
    // M5: pull analytics snapshots.
    console.log("[worker] sync-analytics (stub)");
  });

  console.log("[worker] ready");
  const shutdown = async () => { await boss.stop(); process.exit(0); };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => { console.error(err); process.exit(1); });
