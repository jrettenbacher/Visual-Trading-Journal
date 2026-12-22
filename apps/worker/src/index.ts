import { createDb, createPool, requireDatabaseUrl, schema } from "@vtj/db";
import { runMigrations } from "@vtj/db/migrate";
import { connectionsWithoutCheck, recomputeConnection } from "./core/recompute.ts";
import { importFiles } from "./flex/import-file.ts";
import { enqueueDueConfirmImports, enqueueDueDailyImports } from "./flex/schedule.ts";
import { QUEUES } from "./jobs.ts";
import { restoreProduction, runBackup, runRestoreTest } from "./ops/backup.ts";
import { BlobContainer, ManagedIdentityToken } from "./ops/blob.ts";
import { reportConnectionWarnings } from "./ops/checks.ts";
import { emitOps, errorMessage, OPS_EVENTS } from "./ops/events.ts";
import { refreshQuotes } from "./quotes/refresh.ts";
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
 *   backup    Datenbank mit pg_dump in den Storage Account sichern (täglicher Job)
 *   restore-test
 *             neueste Sicherung in eine Wegwerf-Datenbank einspielen und
 *             prüfen (monatlicher Job)
 *   restore <sicherung|latest> --yes
 *             Notfall: Produktionsdatenbank auf eine Sicherung zurücksetzen
 *             (sichert vorher den aktuellen Stand), siehe docs/betrieb.md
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
        const confirms = await enqueueDueConfirmImports(worker.db, worker.boss);
        if (confirms.length > 0)
          console.log(`${confirms.length} Abrufe der Handelsbestätigungen angelegt`);
        await waitForQueueIdle(worker.db, QUEUES.flexSync, RUN_ONCE_MAX_MS);
        // Depots, die noch nie gerechnet wurden (z. B. Daten aus der Zeit vor M2).
        for (const id of await connectionsWithoutCheck(worker.db)) {
          await recomputeConnection(worker.db, id);
          console.log(`Verbindung ${id} neu berechnet`);
        }
        await reportConnectionWarnings(worker.db);
        const quotes = await refreshQuotes(worker.db, process.env.TWELVE_DATA_API_KEY);
        if (quotes > 0) console.log(`${quotes} Fondskurse aktualisiert`);
        emitOps(OPS_EVENTS.workerRun, { dailyImports: daily.length });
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
        enqueueDueDailyImports(worker.db, worker.boss)
          .then(() => enqueueDueConfirmImports(worker.db, worker.boss))
          .then(() => refreshQuotes(worker.db, process.env.TWELVE_DATA_API_KEY))
          .catch((err: unknown) => console.error("Planung täglicher Importe", err));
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
    case "backup": {
      await runBackup({ databaseUrl: url, store: backupStore() });
      return;
    }
    case "restore-test": {
      const r = await runRestoreTest({ databaseUrl: url, store: backupStore() });
      console.log(
        `Wiederherstellung von ${r.dump} geprüft: ${r.tables} Tabellen, ${r.rows} Zeilen`,
      );
      return;
    }
    case "restore": {
      const [which, confirm] = args;
      if (!which || confirm !== "--yes") {
        throw new Error(
          "Aufruf: restore <vtj/…/vtj-….dump|latest> --yes (überschreibt die Datenbank)",
        );
      }
      const r = await restoreProduction({ databaseUrl: url, store: backupStore() }, which);
      console.log(
        `Datenbank auf ${r.dump} zurückgesetzt (${r.tables} Tabellen, ${r.rows} Zeilen). ` +
          `Stand davor gesichert als ${r.safetyBackup}. Jetzt migrate ausführen.`,
      );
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
        `Unbekannter Befehl "${command}". Erlaubt: migrate, run-once, serve, recompute, backup, restore-test, restore, import-file`,
      );
  }
}

/** Storage Account und Container der Sicherungen (aus infra/modules/apps.bicep). */
function backupStore(): BlobContainer {
  const account = process.env.BACKUP_STORAGE_ACCOUNT;
  const container = process.env.BACKUP_CONTAINER ?? "db-backups";
  if (!account) throw new Error("BACKUP_STORAGE_ACCOUNT fehlt");
  return new BlobContainer(account, container, ManagedIdentityToken.fromEnv());
}

const command = process.argv[2];
main(command, process.argv.slice(3)).catch((err: unknown) => {
  console.error(err);
  emitOps(OPS_EVENTS.jobFailed, { command: command ?? null, message: errorMessage(err) }, "error");
  process.exit(1);
});
