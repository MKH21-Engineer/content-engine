import { PgBoss } from "pg-boss";

export const QUEUES = {
  publishArticle: "publish-article",
  syncAnalytics: "sync-analytics",
} as const;

let boss: PgBoss | undefined;

/** Shared pg-boss instance; runs on the same Postgres as the app (no extra infra). */
export async function getBoss(): Promise<PgBoss> {
  if (boss) return boss;
  const instance = new PgBoss(process.env.DATABASE_URL!);
  instance.on("error", (err) => console.error("[pg-boss]", err));
  await instance.start();
  await instance.createQueue(QUEUES.publishArticle, { retryLimit: 3, retryBackoff: true });
  await instance.createQueue(QUEUES.syncAnalytics, { retryLimit: 2, retryBackoff: true });
  boss = instance;
  return instance;
}
