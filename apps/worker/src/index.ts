import { requireDatabaseUrl } from "@vtj/db";
import { runMigrations } from "@vtj/db/migrate";
<<<<<<< HEAD
import { enqueueDueDailyImports } from "./flex/schedule.ts";
import { QUEUES } from "./jobs.ts";
import { startWorker, waitForJobs, waitForQueueIdle } from "./worker.ts";

/** Container Apps Job hat 60 Minuten; Backfills halten nach 45 Minuten zwischen zwei Blöcken an. */
const RUN_ONCE_BACKFILL_MS = 45 * 60_000;
const RUN_ONCE_MAX_MS = 55 * 60_000;
=======
import { QUEUES } from "./jobs.ts";
import { startWorker, waitForJobs } from "./worker.ts";
>>>>>>> origin/main

/**
 * Befehle:
 *   migrate   Datenbankmigrationen anwenden (Container Apps Job beim Deployment)
<<<<<<< HEAD
 *   run-once  fällige tägliche Importe anlegen, Warteschlangen abarbeiten und
 *             beenden (zeitgesteuerter Container Apps Job, alle 10 Minuten)
=======
 *   run-once  Warteschlangen abarbeiten und beenden (zeitgesteuerter Container Apps Job)
>>>>>>> origin/main
 *   serve     dauerhaft laufen (lokale Entwicklung)
 */
async function main(command: string | undefined): Promise<void> {
  const url = requireDatabaseUrl();

  switch (command) {
    case "migrate": {
      await runMigrations(url);
      console.log("Migrationen angewendet");
      return;
    }
    case "run-once": {
<<<<<<< HEAD
      const worker = await startWorker(url, { deadline: Date.now() + RUN_ONCE_BACKFILL_MS });
=======
      const worker = await startWorker(url);
>>>>>>> origin/main
      try {
        const id = await worker.boss.send(QUEUES.heartbeat, { trigger: "run-once" });
        if (!id) throw new Error("Heartbeat-Job konnte nicht angelegt werden");
        await waitForJobs(worker.boss, [{ queue: QUEUES.heartbeat, id }]);
<<<<<<< HEAD
        const daily = await enqueueDueDailyImports(worker.db, worker.boss);
        if (daily.length > 0) console.log(`${daily.length} tägliche Importe angelegt`);
        await waitForQueueIdle(worker.db, QUEUES.flexSync, RUN_ONCE_MAX_MS);
=======
>>>>>>> origin/main
        console.log("Alle Jobs erledigt");
      } finally {
        await worker.stop();
      }
      return;
    }
    case "serve": {
      const worker = await startWorker(url);
      await worker.boss.send(QUEUES.heartbeat, { trigger: "serve" });
<<<<<<< HEAD
      // Lokal: alle 10 Minuten prüfen, ob der tägliche Import fällig ist.
      const tick = () =>
        enqueueDueDailyImports(worker.db, worker.boss).catch((err: unknown) =>
          console.error("Planung täglicher Importe", err),
        );
      await tick();
      const timer = setInterval(tick, 10 * 60_000);
      console.log("Worker läuft");
      const shutdown = async () => {
        clearInterval(timer);
=======
      console.log("Worker läuft");
      const shutdown = async () => {
>>>>>>> origin/main
        await worker.stop();
        process.exit(0);
      };
      process.on("SIGTERM", shutdown);
      process.on("SIGINT", shutdown);
      return;
    }
    default:
      throw new Error(`Unbekannter Befehl "${command}". Erlaubt: migrate, run-once, serve`);
  }
}

main(process.argv[2]).catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
