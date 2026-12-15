import { requireDatabaseUrl } from "@vtj/db";
import { runMigrations } from "@vtj/db/migrate";
import { enqueueDueDailyImports } from "./flex/schedule.ts";
import { QUEUES } from "./jobs.ts";
import { startWorker, waitForJobs, waitForQueueIdle } from "./worker.ts";

/** Container Apps Job hat 60 Minuten; Backfills halten nach 45 Minuten zwischen zwei Blöcken an. */
const RUN_ONCE_BACKFILL_MS = 45 * 60_000;
const RUN_ONCE_MAX_MS = 55 * 60_000;

/**
 * Befehle:
 *   migrate   Datenbankmigrationen anwenden (Container Apps Job beim Deployment)
 *   run-once  fällige tägliche Importe anlegen, Warteschlangen abarbeiten und
 *             beenden (zeitgesteuerter Container Apps Job, alle 10 Minuten)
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
      const worker = await startWorker(url, { deadline: Date.now() + RUN_ONCE_BACKFILL_MS });
      try {
        const id = await worker.boss.send(QUEUES.heartbeat, { trigger: "run-once" });
        if (!id) throw new Error("Heartbeat-Job konnte nicht angelegt werden");
        await waitForJobs(worker.boss, [{ queue: QUEUES.heartbeat, id }]);
        const daily = await enqueueDueDailyImports(worker.db, worker.boss);
        if (daily.length > 0) console.log(`${daily.length} tägliche Importe angelegt`);
        await waitForQueueIdle(worker.db, QUEUES.flexSync, RUN_ONCE_MAX_MS);
        console.log("Alle Jobs erledigt");
      } finally {
        await worker.stop();
      }
      return;
    }
    case "serve": {
      const worker = await startWorker(url);
      await worker.boss.send(QUEUES.heartbeat, { trigger: "serve" });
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
