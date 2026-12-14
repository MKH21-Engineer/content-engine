import { getBoss } from "../lib/jobs/boss";
import { registerWorkers } from "../lib/jobs/handlers";

async function main() {
  const boss = await getBoss({ worker: true });
  await registerWorkers(boss);
  console.log("[worker] ready: watching for scheduled publishing jobs. Press Ctrl+C to stop.");

  const shutdown = async () => {
    console.log("[worker] stopping...");
    await boss.stop({ graceful: true, timeout: 10_000 });
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
