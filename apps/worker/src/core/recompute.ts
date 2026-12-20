import { analyzeAccounts } from "@vtj/analysis";
import { type Database, schema } from "@vtj/db";
import { eq, inArray, notExists } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

/**
 * Neuberechnung der abgeleiteten Tabellen (Lots, Schließungen, Kampagnen,
 * Abgleich mit IBKR) aus den Faktentabellen (geladen über `@vtj/analysis`)
 * mit dem Rechenkern. Die abgeleiteten Zeilen der Depots werden in einer
 * Transaktion gelöscht und neu geschrieben.
 *
 * Gerechnet wird je Flex-Verbindung über alle ihre Depots, damit interne
 * Überträge zwischen Unterkonten beide Seiten sehen.
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export interface RecomputeResult {
  accounts: { ibkrAccountId: string; ok: boolean; openLots: number; campaigns: number }[];
}

const CHUNK = 500;

async function insertChunked<T extends PgTable>(
  tx: Tx,
  table: T,
  rows: T["$inferInsert"][],
): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) {
    await tx.insert(table).values(rows.slice(i, i + CHUNK));
  }
}

/** Rechnet die Depots neu und ersetzt ihre abgeleiteten Zeilen. */
export async function recomputeAccounts(
  db: Database,
  accountIds: string[],
): Promise<RecomputeResult> {
  if (accountIds.length === 0) return { accounts: [] };
  const { analysis, ibkrToId } = await analyzeAccounts(db, accountIds);
  const idOf = (ibkr: string): string => {
    const id = ibkrToId.get(ibkr);
    if (!id) throw new Error(`Depot ${ibkr} unbekannt`);
    return id;
  };
  const s = (v: { toString(): string }) => v.toString();
  const sOrNull = (v: { toString(): string } | null) => (v == null ? null : v.toString());

  const lots: (typeof schema.lot.$inferInsert)[] = analysis.fifo.openLots.map((l) => ({
    accountId: idOf(l.accountId),
    conid: l.instrument.conid,
    openKey: l.openKey,
    openDateTime: l.openDateTime,
    side: l.side,
    originalQuantity: s(l.originalQuantity),
    quantity: s(l.quantity),
    cost: s(l.cost),
    costBase: s(l.costBase),
    currency: l.instrument.currency,
    fromTransfer: l.fromTransfer,
  }));
  const closings: (typeof schema.lotClosing.$inferInsert)[] = analysis.fifo.closings.map((c) => ({
    accountId: idOf(c.accountId),
    conid: c.instrument.conid,
    closeKey: c.closeKey,
    openKey: c.openKey,
    openDateTime: c.openDateTime,
    closeDateTime: c.closeDateTime,
    closeDate: c.closeDate,
    side: c.side,
    outcome: c.outcome,
    quantity: s(c.quantity),
    cost: s(c.cost),
    proceeds: s(c.proceeds),
    realized: s(c.realized),
    realizedBase: s(c.realizedBase),
    currency: c.instrument.currency,
  }));
  const campaigns: (typeof schema.campaign.$inferInsert)[] = analysis.campaigns.map((c) => ({
    accountId: idOf(c.accountId),
    campaignKey: c.id,
    underlyingKey: c.underlyingKey,
    symbol: c.symbol,
    currency: c.currency,
    status: c.status,
    firstDateTime: c.firstDateTime,
    lastDateTime: c.lastDateTime,
    holdingDays: c.holdingDays,
    orderCount: c.orderCount,
    cashflowTotal: s(c.cashflow.total),
    cashflowOptions: s(c.cashflow.options),
    cashflowStocks: s(c.cashflow.stocks),
    realized: s(c.realized),
    realizedBase: s(c.realizedBase),
    stockQuantity: s(c.stock.quantity),
    stockCost: s(c.stock.cost),
    avgCost: sOrNull(c.stock.avgCost),
    effectiveCost: sOrNull(c.stock.effectiveCost),
    nextExpiry: c.nextExpiry,
    bound: s(c.bound),
    investedLong: s(c.investedLong),
    investedShort: s(c.investedShort),
    marketValue: sOrNull(c.marketValue),
    profit: sOrNull(c.profit),
    legs: c.legs.map((l) => ({
      conid: l.instrument.conid,
      symbol: l.instrument.symbol,
      assetCategory: l.instrument.assetCategory,
      putCall: l.instrument.putCall,
      strike: sOrNull(l.instrument.strike),
      expiry: l.instrument.expiry,
      multiplier: s(l.instrument.multiplier),
      quantity: s(l.quantity),
      cost: s(l.cost),
    })),
    optionStats: c.optionStats.map((o) => ({
      kind: o.kind,
      total: s(o.total),
      expired: s(o.expired.contracts),
      assigned: s(o.assigned.contracts),
      closed: s(o.closed.contracts),
    })),
    executionKeys: c.executionKeys,
  }));

  const rec = analysis.reconciliation;
  const result: RecomputeResult = { accounts: [] };
  const checks = [...ibkrToId.entries()].map(([ibkr, id]) => {
    const positionDiffs = rec.positions
      .filter((d) => d.accountId === ibkr)
      .map((d) => ({ conid: d.conid, symbol: d.symbol, computed: s(d.computed), ibkr: s(d.ibkr) }));
    const realizedDiffs = rec.realized
      .filter((d) => d.accountId === ibkr)
      .map((d) => ({ key: d.key, symbol: d.symbol, computed: s(d.computed), ibkr: s(d.ibkr) }));
    const warnings = analysis.warnings.filter(
      (w) => w.startsWith(`${ibkr}:`) || w.startsWith(`${ibkr} `),
    );
    const openLots = lots.filter((l) => l.accountId === id).length;
    const campaignCount = campaigns.filter((c) => c.accountId === id).length;
    const ok = positionDiffs.length === 0 && realizedDiffs.length === 0;
    result.accounts.push({ ibkrAccountId: ibkr, ok, openLots, campaigns: campaignCount });
    return {
      accountId: id,
      computedAt: new Date(),
      positionsAsOf: rec.asOf.get(ibkr) ?? null,
      ok,
      positionDiffs,
      realizedDiffs,
      warnings,
      executions: analysis.orders
        .filter((o) => o.accountId === ibkr)
        .reduce((n, o) => n + o.executions.length, 0),
      openLots,
      campaigns: campaignCount,
    };
  });

  await db.transaction(async (tx) => {
    await tx.delete(schema.lot).where(inArray(schema.lot.accountId, accountIds));
    await tx.delete(schema.lotClosing).where(inArray(schema.lotClosing.accountId, accountIds));
    await tx.delete(schema.campaign).where(inArray(schema.campaign.accountId, accountIds));
    await tx.delete(schema.accountCheck).where(inArray(schema.accountCheck.accountId, accountIds));
    await insertChunked(tx, schema.lot, lots);
    await insertChunked(tx, schema.lotClosing, closings);
    await insertChunked(tx, schema.campaign, campaigns);
    await insertChunked(tx, schema.accountCheck, checks);
  });
  return result;
}

/** Alle Depots einer Flex-Verbindung neu rechnen. */
export async function recomputeConnection(
  db: Database,
  connectionId: string,
): Promise<RecomputeResult> {
  const accounts = await db
    .select({ id: schema.brokerAccount.id })
    .from(schema.brokerAccount)
    .where(eq(schema.brokerAccount.flexConnectionId, connectionId));
  return recomputeAccounts(
    db,
    accounts.map((a) => a.id),
  );
}

/** Verbindungen mit Depots, für die noch nie gerechnet wurde (z. B. nach dem Deployment). */
export async function connectionsWithoutCheck(db: Database): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: schema.brokerAccount.flexConnectionId })
    .from(schema.brokerAccount)
    .where(
      notExists(
        db
          .select({ one: schema.accountCheck.accountId })
          .from(schema.accountCheck)
          .where(eq(schema.accountCheck.accountId, schema.brokerAccount.id)),
      ),
    );
  return rows.map((r) => r.id).filter((id): id is string => id != null);
}
