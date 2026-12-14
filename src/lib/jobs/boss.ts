import { PgBoss } from "pg-boss";

export const QUEUES = {
  publishArticle: "publish-article",
  syncAnalytics: "sync-analytics",
} as const;

// One connection per process, even when dev-server reloads re-evaluate this module.
const g = globalThis as unknown as { __boss?: Promise<PgBoss> };

async function create(worker: boolean): Promise<PgBoss> {
  // The web app only sends jobs; the worker process also runs the scheduler and queue maintenance.
  const instance = new PgBoss({ connectionString: process.env.DATABASE_URL!, ...(worker ? {} : { supervise: false, schedule: false }) });
  instance.on("error", (err) => console.error("[pg-boss]", err));
  await instance.start();
  // Publishing retries twice more with a growing delay (10 s, then 20 s) before it is marked failed.
  await instance.createQueue(QUEUES.publishArticle, { retryLimit: 2, retryDelay: 10, retryBackoff: true });
  await instance.createQueue(QUEUES.syncAnalytics, { retryLimit: 2, retryDelay: 30, retryBackoff: true });
  return instance;
}

/** Shared pg-boss instance on the same Postgres as the app (no extra infrastructure). */
export function getBoss(opts: { worker?: boolean } = {}): Promise<PgBoss> {
  g.__boss ??= create(opts.worker ?? true).catch((err) => {
    g.__boss = undefined; // let the next call try again
    throw err;
  });
  return g.__boss;
}

export async function stopBoss(): Promise<void> {
  const pending = g.__boss;
  g.__boss = undefined;
  if (pending) await (await pending).stop({ graceful: true, timeout: 5000 });
}

/** Queues a publishing job to run at `runAt` (immediately if that is in the past). */
export async function enqueuePublish(publishingJobId: string, runAt: Date): Promise<void> {
  const boss = await getBoss({ worker: false });
  await boss.send(QUEUES.publishArticle, { publishingJobId }, { startAfter: runAt, singletonKey: publishingJobId });
}
