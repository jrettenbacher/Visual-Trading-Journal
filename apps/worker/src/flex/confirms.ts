import { settledUntil } from "@vtj/analysis";
import { type Database, schema } from "@vtj/db";
import {
  type FlexClient,
  FlexError,
  parseTradeConfirmXml,
  STATEMENT_NOT_AVAILABLE,
} from "@vtj/flex";
import { and, eq, lte, sql } from "drizzle-orm";

/**
 * Handelsbestätigungen (Flex-Query-Typ TCF, Zeitraum "Heute") abrufen und als
 * vorläufige Ausführungen speichern. Was die Tagesabrechnung schon abdeckt,
 * wird gelöscht; die Web-App blendet solche Zeilen ohnehin aus.
 *
 * Ein Fehler hier stört die Verbindung nicht: er steht in
 * `last_confirm_error`, Status und täglicher Import bleiben unberührt.
 */

type Connection = typeof schema.flexConnection.$inferSelect;

export interface ConfirmResult {
  stored: number;
  removed: number;
  /** Ausführungen von Depots, die die Verbindung (noch) nicht kennt. */
  unknownAccounts: number;
  error?: string;
}

/** Übernimmt eine TCF-Datei. */
export async function ingestTradeConfirms(
  db: Database,
  connection: Connection,
  xml: string | null,
): Promise<ConfirmResult> {
  const report = xml ? parseTradeConfirmXml(xml) : { confirms: [], skipped: 0, queryName: null };
  const accounts = await db
    .select({ id: schema.brokerAccount.id, ibkr: schema.brokerAccount.ibkrAccountId })
    .from(schema.brokerAccount)
    .where(eq(schema.brokerAccount.flexConnectionId, connection.id));
  const idOf = new Map(accounts.map((a) => [a.ibkr, a.id]));
  const covered = await settledUntil(
    db,
    accounts.map((a) => a.id),
  );

  const rows = report.confirms.flatMap((c) => {
    const accountId = idOf.get(c.accountId);
    if (!accountId) return [];
    const until = covered.get(accountId);
    if (until && c.tradeDate && c.tradeDate <= until) return [];
    return [{ accountId, ibkrKey: c.key, raw: c.raw, conid: c.conid, tradeDate: c.tradeDate }];
  });
  const unknownAccounts = report.confirms.filter((c) => !idOf.has(c.accountId)).length;

  return db.transaction(async (tx) => {
    let removed = 0;
    for (const [accountId, until] of covered) {
      const deleted = await tx
        .delete(schema.tradeConfirm)
        .where(
          and(
            eq(schema.tradeConfirm.accountId, accountId),
            lte(schema.tradeConfirm.tradeDate, until),
          ),
        )
        .returning({ id: schema.tradeConfirm.id });
      removed += deleted.length;
    }
    if (rows.length) {
      await tx
        .insert(schema.tradeConfirm)
        .values(rows)
        .onConflictDoUpdate({
          target: [schema.tradeConfirm.accountId, schema.tradeConfirm.ibkrKey],
          set: {
            raw: sql`excluded.raw`,
            conid: sql`excluded.conid`,
            tradeDate: sql`excluded.trade_date`,
            importedAt: sql`now()`,
          },
        });
    }
    return { stored: rows.length, removed, unknownAccounts };
  });
}

/** Ruft die Handelsbestätigungen einer Verbindung ab, falls eine Query-ID hinterlegt ist. */
export async function syncTradeConfirms(
  deps: { db: Database; client: FlexClient; log?: (m: string) => void },
  connection: Connection,
  token: string,
): Promise<ConfirmResult | null> {
  const queryId = connection.queryIds.tradeConfirm;
  if (!queryId) return null;
  const log = deps.log ?? ((m: string) => console.log(m));
  let result: ConfirmResult;
  try {
    let xml: string | null = null;
    try {
      const fetched = await deps.client.fetchStatement({
        token,
        queryId,
        limiterKey: connection.id,
      });
      xml = fetched.xml;
    } catch (err) {
      // 1003: heute noch keine Ausführungen.
      if (!(err instanceof FlexError && err.code === STATEMENT_NOT_AVAILABLE)) throw err;
    }
    result = await ingestTradeConfirms(deps.db, connection, xml);
    log(
      `Flex ${connection.label}: Handelsbestätigungen ${result.stored} vorläufig, ${result.removed} abgedeckt entfernt`,
    );
  } catch (err) {
    const message = (err as Error).message.slice(0, 2_000);
    log(`Flex ${connection.label}: Handelsbestätigungen fehlgeschlagen: ${message}`);
    result = { stored: 0, removed: 0, unknownAccounts: 0, error: message };
  }
  await deps.db
    .update(schema.flexConnection)
    .set({ lastConfirmAt: new Date(), lastConfirmError: result.error ?? null })
    .where(eq(schema.flexConnection.id, connection.id));
  return result;
}
