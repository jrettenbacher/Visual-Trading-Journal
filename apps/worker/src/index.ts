import { requireDatabaseUrl } from "@vtj/db";
import { runMigrations } from "@vtj/db/migrate";
import { QUEUES } from "./jobs.ts";
import { startWorker, waitForJobs } from "./worker.ts";

/**
 * Befehle:
 *   migrate   Datenbankmigrationen anwenden (Container Apps Job beim Deployment)
 *   run-once  Warteschlangen abarbeiten und beenden (zeitgesteuerter Container Apps Job)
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
      const worker = await startWorker(url);
      try {
        const id = await worker.boss.send(QUEUES.heartbeat, { trigger: "run-once" });
        if (!id) throw new Error("Heartbeat-Job konnte nicht angelegt werden");
        await waitForJobs(worker.boss, [{ queue: QUEUES.heartbeat, id }]);
        console.log("Alle Jobs erledigt");
      } finally {
        await worker.stop();
      }
      return;
    }
    case "serve": {
      const worker = await startWorker(url);
      await worker.boss.send(QUEUES.heartbeat, { trigger: "serve" });
      console.log("Worker läuft");
      const shutdown = async () => {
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
