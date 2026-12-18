import { type Database, schema } from "@vtj/db";
import {
  addDays,
  type DateRange,
  decryptToken,
  type FlexClient,
  FlexError,
  type FlexSyncJob,
  MAX_FLEX_DAYS,
  planBlocks,
  todayInBerlin,
} from "@vtj/flex";
import { and, eq, inArray, max, min } from "drizzle-orm";
import { IngestError, ingestStatement } from "./ingest.ts";

/**
 * Ablauf eines Flex-Jobs je Verbindung.
 *
 * daily:    letzte Tage seit dem letzten erfolgreichen Import (mit 5 Tagen
 *           Überlappung, weil IBKR Buchungen nachträglich korrigiert). Ist die
 *           Historie noch nicht vollständig, läuft stattdessen der Backfill.
 * backfill: Historie seit Kontoeröffnung in 365-Tage-Blöcken, ältester
 *           zuerst. Fertige Blöcke werden übersprungen, ein Abbruch setzt beim
 *           ersten fehlenden Block wieder an. Kennt die App die Depots noch
 *           nicht, holt sie zuerst das letzte Jahr, um Konten und
 *           Eröffnungsdatum zu erfahren.
 *
 * Fehler, bei denen ein neuer Versuch nichts bringt (Token abgelaufen, falsche
 * Query, kaputte Datei), werden an der Verbindung vermerkt und beenden den Job
 * ohne Wiederholung. Vorübergehende Fehler werfen, pg-boss versucht es nach
 * einer Stunde erneut.
 */

export interface SyncDeps {
  db: Database;
  client: FlexClient;
  tokenKey: Buffer;
  /** Heute in Berlin; für Tests überschreibbar. */
  today?: () => string;
  /** Nach diesem Zeitpunkt (ms) hält der Backfill zwischen zwei Blöcken an. */
  deadline?: number;
  log?: (message: string) => void;
}

export interface SyncResult {
  imported: DateRange[];
  skipped: DateRange[];
  /** Backfill wegen der Zeitgrenze angehalten; der Job soll erneut eingeplant werden. */
  paused?: boolean;
  error?: { code: string | null; message: string };
}

const OVERLAP_DAYS = 5;

type Connection = typeof schema.flexConnection.$inferSelect;

export async function runFlexSync(deps: SyncDeps, job: FlexSyncJob): Promise<SyncResult> {
  const log = deps.log ?? ((m: string) => console.log(m));
  const [connection] = await deps.db
    .select()
    .from(schema.flexConnection)
    .where(eq(schema.flexConnection.id, job.connectionId));
  if (!connection) {
    log(`Flex-Verbindung ${job.connectionId} existiert nicht mehr, Job übersprungen`);
    return { imported: [], skipped: [] };
  }

  await deps.db
    .update(schema.flexConnection)
    .set({ lastAttemptAt: new Date() })
    .where(eq(schema.flexConnection.id, connection.id));

  const queryId = connection.queryIds.activity;
  if (!connection.tokenCiphertext || !queryId) {
    return markError(deps.db, connection, null, "Token oder Query-ID fehlt");
  }
  let token: string;
  try {
    token = decryptToken(connection.tokenCiphertext, deps.tokenKey);
  } catch {
    return markError(
      deps.db,
      connection,
      "token-key",
      "Token lässt sich nicht entschlüsseln (TOKEN_ENCRYPTION_KEY geändert?). Bitte den Token neu eingeben.",
    );
  }
  const yesterday = addDays((deps.today ?? todayInBerlin)(), -1);

  const result: SyncResult = { imported: [], skipped: [] };
  const importRange = async (range: DateRange, mode: "daily" | "backfill") => {
    log(`Flex ${connection.label}: ${mode} ${range.from} bis ${range.to}`);
    const fetched = await deps.client.fetchStatement({
      token,
      queryId,
      limiterKey: connection.id,
      range,
    });
    await ingestStatement(deps.db, {
      connection,
      xml: fetched.xml,
      range,
      mode,
      referenceCode: fetched.referenceCode,
    });
    result.imported.push(range);
  };

  try {
    const lastImported = await lastSuccessfulTo(deps.db, connection.id);
    if (job.mode === "daily" && connection.backfillCompletedAt && lastImported) {
      const from = maxDate(
        addDays(lastImported, -OVERLAP_DAYS),
        addDays(yesterday, -(MAX_FLEX_DAYS - 1)),
      );
      if (from <= yesterday) await importRange({ from, to: yesterday }, "daily");
    } else {
      await backfill(deps, connection, yesterday, importRange, result);
    }
  } catch (err) {
    if (err instanceof FlexError && err.transient) {
      // Wird von pg-boss nach einer Stunde wiederholt.
      await deps.db
        .update(schema.flexConnection)
        .set({ lastErrorCode: err.code, lastError: err.message })
        .where(eq(schema.flexConnection.id, connection.id));
      throw err;
    }
    if (err instanceof FlexError || err instanceof IngestError) {
      return {
        ...(await markError(deps.db, connection, err.code, err.message)),
        ...result,
        error: { code: err.code, message: err.message },
      };
    }
    throw err;
  }

  if (result.paused) return result;
  await deps.db
    .update(schema.flexConnection)
    .set({ status: "ok", lastError: null, lastErrorCode: null, lastSyncAt: new Date() })
    .where(eq(schema.flexConnection.id, connection.id));
  return result;
}

async function backfill(
  deps: SyncDeps,
  connection: Connection,
  yesterday: string,
  importRange: (range: DateRange, mode: "backfill") => Promise<void>,
  result: SyncResult,
): Promise<void> {
  let start = connection.historyStart ?? (await earliestOpening(deps.db, connection.id));
  if (!start) {
    // Depots und Eröffnungsdatum aus dem letzten Jahr lernen.
    await importRange(
      { from: addDays(yesterday, -(MAX_FLEX_DAYS - 1)), to: yesterday },
      "backfill",
    );
    start = await earliestOpening(deps.db, connection.id);
    if (!start) {
      throw new IngestError(
        "Eröffnungsdatum unbekannt: bitte an der Verbindung einen Beginn der Historie eintragen oder den Abschnitt Account Information in der Query aktivieren",
        "history-start",
      );
    }
  }

  const done = await completedRanges(deps.db, connection.id);
  for (const block of planBlocks(start, yesterday)) {
    if (done.has(`${block.from}|${block.to}`)) {
      result.skipped.push(block);
      continue;
    }
    if (deps.deadline !== undefined && Date.now() > deps.deadline) {
      result.paused = true;
      return;
    }
    await importRange(block, "backfill");
  }
  await deps.db
    .update(schema.flexConnection)
    .set({ backfillCompletedAt: new Date() })
    .where(eq(schema.flexConnection.id, connection.id));
}

async function markError(
  db: Database,
  connection: Connection,
  code: string | null,
  message: string,
): Promise<SyncResult> {
  await db
    .update(schema.flexConnection)
    .set({ status: "error", lastErrorCode: code, lastError: message })
    .where(eq(schema.flexConnection.id, connection.id));
  return { imported: [], skipped: [], error: { code, message } };
}

async function lastSuccessfulTo(db: Database, connectionId: string): Promise<string | null> {
  const [row] = await db
    .select({ to: max(schema.importRun.toDate) })
    .from(schema.importRun)
    .where(
      and(
        eq(schema.importRun.connectionId, connectionId),
        inArray(schema.importRun.status, ["success", "duplicate"]),
      ),
    );
  return row?.to ?? null;
}

async function earliestOpening(db: Database, connectionId: string): Promise<string | null> {
  const [row] = await db
    .select({ opened: min(schema.brokerAccount.openedOn) })
    .from(schema.brokerAccount)
    .where(eq(schema.brokerAccount.flexConnectionId, connectionId));
  return row?.opened ?? null;
}

async function completedRanges(db: Database, connectionId: string): Promise<Set<string>> {
  const rows = await db
    .select({ from: schema.importRun.fromDate, to: schema.importRun.toDate })
    .from(schema.importRun)
    .where(
      and(
        eq(schema.importRun.connectionId, connectionId),
        inArray(schema.importRun.status, ["success", "duplicate"]),
      ),
    );
  return new Set(rows.map((r) => `${r.from}|${r.to}`));
}

function maxDate(a: string, b: string): string {
  return a > b ? a : b;
}
