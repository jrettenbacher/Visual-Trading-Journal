import { type Database, schema } from "@vtj/db";
import {
  addDays,
  type DateRange,
  daysInclusive,
  decryptToken,
  type FlexClient,
  FlexError,
  type FlexSyncJob,
  MAX_FLEX_DAYS,
  parseFlexDate,
  planBlocks,
  STATEMENT_NOT_AVAILABLE,
  statementRange,
  todayInBerlin,
} from "@vtj/flex";
import { and, eq, inArray, max, min } from "drizzle-orm";
import { type RecomputeResult, recomputeConnection } from "../core/recompute.ts";
import { type ConfirmResult, syncTradeConfirms } from "./confirms.ts";
import { finishRun, IngestError, ingestStatement } from "./ingest.ts";

/**
 * Ablauf eines Flex-Jobs je Verbindung.
 *
 * daily:    letzte Tage seit dem letzten erfolgreichen Import (mit 5 Tagen
 *           Überlappung, weil IBKR Buchungen nachträglich korrigiert). Ist die
 *           Historie noch nicht vollständig, läuft stattdessen der Backfill.
 * backfill: Historie seit Kontoeröffnung in 365-Tage-Blöcken, ältester
 *           zuerst. Fertige Blöcke werden übersprungen, ein Abbruch setzt beim
 *           ersten fehlenden Block wieder an. Kennt die App die Depots noch
 *           nicht, holt sie zuerst einen kurzen Zeitraum, um Konten und
 *           Eröffnungsdatum zu erfahren (siehe DISCOVERY_DAYS).
 *
 * Endet ein Zeitraum an einem Samstag, fragt die App nur bis Freitag ab, weil
 * IBKR sonst 1003 meldet (statementRange).
 *
 * Fehler 1003 (kein Bericht für den Zeitraum, z. B. vor Kontoeröffnung oder
 * vor der ersten Buchung) bricht den Backfill nicht ab: der Block wird einmal
 * halbiert neu versucht, Hälften ohne Bericht werden protokolliert, die
 * übrigen Blöcke laufen weiter, und an der Verbindung steht ein Hinweis.
 *
 * confirms: nur die Handelsbestätigungen des laufenden Tages (queryIds.tradeConfirm);
 *           ändert weder Status noch letzten Import der Verbindung. Nach jedem
 *           täglichen Import laufen sie zusätzlich mit, damit Abgedecktes
 *           verschwindet.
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
  /** Blöcke, für die IBKR keinen Bericht liefert (1003). */
  unavailable?: DateRange[];
  /** Backfill wegen der Zeitgrenze angehalten; der Job soll erneut eingeplant werden. */
  paused?: boolean;
  error?: { code: string | null; message: string };
  /** Ergebnis der Neuberechnung (Lots, Kampagnen, Abgleich) nach dem Import. */
  recompute?: RecomputeResult;
  recomputeError?: string;
  /** Handelsbestätigungen, falls eine Query-ID dafür hinterlegt ist. */
  confirms?: ConfirmResult;
}

const OVERLAP_DAYS = 5;

/**
 * Zeiträume für die erste Abfrage einer neuen Verbindung, vom längsten zum
 * kürzesten. Liefert IBKR für einen Zeitraum keinen Bericht (1003, etwa weil
 * das Konto jünger ist), folgt der nächste; null heißt: Zeitraum aus der Query.
 */
const DISCOVERY_DAYS: readonly (number | null)[] = [MAX_FLEX_DAYS, 90, 30, 7, null];

function isNotAvailable(err: unknown): boolean {
  return err instanceof FlexError && err.code === STATEMENT_NOT_AVAILABLE;
}

/** Zeitraum aus dem ersten FlexStatement, wenn die Abfrage ohne fd/td lief. */
function rangeFromXml(xml: string): DateRange | null {
  const m = /<FlexStatement\s[^>]*?fromDate="([^"]+)"[^>]*?toDate="([^"]+)"/.exec(xml);
  const from = parseFlexDate(m?.[1]);
  const to = parseFlexDate(m?.[2]);
  return from && to ? { from, to } : null;
}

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

  if (job.mode !== "confirms") {
    await deps.db
      .update(schema.flexConnection)
      .set({ lastAttemptAt: new Date() })
      .where(eq(schema.flexConnection.id, connection.id));
  }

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
  if (job.mode === "confirms") {
    const confirms = await syncTradeConfirms(deps, connection, token);
    return { imported: [], skipped: [], ...(confirms ? { confirms } : {}) };
  }
  const yesterday = addDays((deps.today ?? todayInBerlin)(), -1);

  const result: SyncResult = { imported: [], skipped: [] };
  const importRange: ImportRange = async (range, mode) => {
    log(
      `Flex ${connection.label}: ${mode} ${range ? `${range.from} bis ${range.to}` : "Zeitraum der Query"}`,
    );
    // Endet der Zeitraum an einem Samstag, fragt die App bis Freitag ab
    // (siehe statementRange); verbucht wird der ganze Zeitraum.
    const query = range ? statementRange(range) : null;
    if (range && !query) {
      log(`Flex ${connection.label}: ${range.from} ist ein Samstag ohne Buchungen, übersprungen`);
      result.skipped.push(range);
      return;
    }
    let fetched: Awaited<ReturnType<FlexClient["fetchStatement"]>>;
    try {
      fetched = await deps.client.fetchStatement({
        token,
        queryId,
        limiterKey: connection.id,
        ...(query ? { range: query } : {}),
      });
    } catch (err) {
      if (range && err instanceof FlexError && !err.transient) {
        await recordFailedRun(deps.db, connection.id, mode, range, err);
      }
      throw err;
    }
    const effective = range ?? rangeFromXml(fetched.xml);
    if (!effective) throw new IngestError("Zeitraum der Flex-Datei nicht lesbar", "parse");
    await ingestStatement(deps.db, {
      connection,
      xml: fetched.xml,
      range: effective,
      mode,
      referenceCode: fetched.referenceCode,
    });
    result.imported.push(effective);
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
  const missing = result.unavailable ?? [];
  await deps.db
    .update(schema.flexConnection)
    .set({
      status: "ok",
      lastErrorCode: missing.length ? STATEMENT_NOT_AVAILABLE : null,
      lastError: missing.length
        ? `Für ${missing.map((r) => `${r.from} bis ${r.to}`).join(", ")} liefert IBKR keinen Bericht (Fehler 1003). Liegt der Zeitraum vor der ersten Buchung, ist das in Ordnung; sonst „Historie ab“ prüfen.`
        : null,
      lastSyncAt: new Date(),
    })
    .where(eq(schema.flexConnection.id, connection.id));

  // Abgeleitete Tabellen neu rechnen, erst wenn die Historie vollständig ist.
  // Ein Fehler hier lässt den Import bestehen; der nächste Lauf rechnet erneut.
  try {
    result.recompute = await recomputeConnection(deps.db, connection.id);
    const diffs = result.recompute.accounts.filter((a) => !a.ok).map((a) => a.ibkrAccountId);
    log(
      `Flex ${connection.label}: neu berechnet${diffs.length ? `, Abweichungen zu IBKR in ${diffs.join(", ")}` : ""}`,
    );
  } catch (err) {
    result.recomputeError = (err as Error).message;
    log(`Flex ${connection.label}: Neuberechnung fehlgeschlagen: ${result.recomputeError}`);
  }
  const confirms = await syncTradeConfirms(deps, connection, token);
  if (confirms) result.confirms = confirms;
  return result;
}

type ImportRange = (range: DateRange | null, mode: "daily" | "backfill") => Promise<void>;

async function recordFailedRun(
  db: Database,
  connectionId: string,
  mode: "daily" | "backfill",
  range: DateRange,
  err: FlexError,
): Promise<void> {
  const [run] = await db
    .insert(schema.importRun)
    .values({ connectionId, mode, fromDate: range.from, toDate: range.to })
    .returning({ id: schema.importRun.id });
  if (run) {
    await finishRun(db, run.id, {
      status: "failed",
      errorCode: err.code,
      errorMessage: err.message.slice(0, 2_000),
    });
  }
}

async function backfill(
  deps: SyncDeps,
  connection: Connection,
  yesterday: string,
  importRange: ImportRange,
  result: SyncResult,
): Promise<void> {
  let start = connection.historyStart ?? (await earliestOpening(deps.db, connection.id));
  if (!start) {
    // Depots und Eröffnungsdatum lernen; bei 1003 mit kürzerem Zeitraum erneut.
    for (const [i, days] of DISCOVERY_DAYS.entries()) {
      try {
        await importRange(
          days === null ? null : { from: addDays(yesterday, -(days - 1)), to: yesterday },
          "backfill",
        );
        break;
      } catch (err) {
        if (!isNotAvailable(err) || i === DISCOVERY_DAYS.length - 1) throw err;
      }
    }
    start = await earliestOpening(deps.db, connection.id);
    if (!start) {
      throw new IngestError(
        "Eröffnungsdatum unbekannt: IBKR liefert kein „Date Opened“. Bitte unter „Verbindung bearbeiten“ bei „Historie ab“ ein Datum eintragen (lieber zu früh als zu spät) oder in der Flex Query bei Account Information das Feld „Date Opened“ aktivieren.",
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
    await importBlock(block, importRange, result);
  }
  await deps.db
    .update(schema.flexConnection)
    .set({ backfillCompletedAt: new Date() })
    .where(eq(schema.flexConnection.id, connection.id));
}

/**
 * Lädt einen Block. Meldet IBKR 1003, wird der Block einmal halbiert: so
 * zeigt sich, ob nur der Zeitraum zu lang war oder es wirklich keinen Bericht
 * gibt. Hälften ohne Bericht werden vermerkt, nicht abgebrochen.
 */
async function importBlock(
  block: DateRange,
  importRange: ImportRange,
  result: SyncResult,
  canSplit = true,
): Promise<void> {
  try {
    await importRange(block, "backfill");
  } catch (err) {
    if (!isNotAvailable(err)) throw err;
    const days = daysInclusive(block.from, block.to);
    if (canSplit && days > 1) {
      const mid = addDays(block.from, Math.floor(days / 2) - 1);
      await importBlock({ from: block.from, to: mid }, importRange, result, false);
      await importBlock({ from: addDays(mid, 1), to: block.to }, importRange, result, false);
      return;
    }
    result.unavailable = [...(result.unavailable ?? []), block];
  }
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
