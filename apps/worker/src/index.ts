import { createDb, createPool, requireDatabaseUrl, schema } from "@vtj/db";
import { runMigrations } from "@vtj/db/migrate";
import { connectionsWithoutCheck, recomputeConnection } from "./core/recompute.ts";
import { importFiles } from "./flex/import-file.ts";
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
 *   recompute Lots, Kampagnen und Abgleich aller Depots neu berechnen
 *   import-file <email> <datei.xml …>
 *             Flex-XML von der Festplatte für einen Nutzer importieren
 *             (lokale Entwicklung, Demo-Daten, E2E-Tests; nie echte Daten ins Repo)
 */
async function main(command: string | undefined, args: string[]): Promise<void> {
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
        // Depots, die noch nie gerechnet wurden (z. B. Daten aus der Zeit vor M2).
        for (const id of await connectionsWithoutCheck(worker.db)) {
          await recomputeConnection(worker.db, id);
          console.log(`Verbindung ${id} neu berechnet`);
        }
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
    case "recompute": {
      const pool = createPool(url);
      const db = createDb(pool);
      try {
        const connections = await db
          .select({ id: schema.flexConnection.id, label: schema.flexConnection.label })
          .from(schema.flexConnection);
        for (const c of connections) {
          const r = await recomputeConnection(db, c.id);
          console.log(`${c.label}: ${JSON.stringify(r.accounts)}`);
        }
      } finally {
        await pool.end();
      }
      return;
    }
    case "import-file": {
      const [email, ...files] = args;
      if (!email || files.length === 0)
        throw new Error("Aufruf: import-file <email> <datei.xml …>");
      const pool = createPool(url);
      try {
        const r = await importFiles(createDb(pool), email, files);
        console.log(`Importiert für ${r.accounts.length} Depot(s)`);
      } finally {
        await pool.end();
      }
      return;
    }
    default:
      throw new Error(
        `Unbekannter Befehl "${command}". Erlaubt: migrate, run-once, serve, recompute, import-file`,
      );
  }
}

main(process.argv[2], process.argv.slice(3)).catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
