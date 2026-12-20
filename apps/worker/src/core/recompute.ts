import { type Analysis, analyze } from "@vtj/core";
import { type Database, schema } from "@vtj/db";
import {
  type FlexReport,
  type FlexStatement,
  type Instrument,
  parseRawRow,
  type RawRowSection,
  toCoreInput,
} from "@vtj/flex";
import { eq, inArray, notExists } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

/**
 * Neuberechnung der abgeleiteten Tabellen (Lots, Schließungen, Kampagnen,
 * Abgleich mit IBKR) aus den Faktentabellen. Die gespeicherten Rohzeilen
 * (`raw`) laufen durch dieselben Schemas wie beim Import und dann durch
 * den Rechenkern. Die abgeleiteten Zeilen der Depots werden in einer
 * Transaktion gelöscht und neu geschrieben.
 *
 * Gerechnet wird je Flex-Verbindung über alle ihre Depots, damit interne
 * Überträge zwischen Unterkonten beide Seiten sehen.
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Database | Tx;

export interface RecomputeResult {
  accounts: { ibkrAccountId: string; ok: boolean; openLots: number; campaigns: number }[];
}

const CHUNK = 500;

interface FactRow {
  accountId: string;
  ibkrKey: string;
  raw: Record<string, string>;
}

async function loadFacts<S extends RawRowSection>(
  db: Executor,
  table: PgTable & { accountId: PgColumn; ibkrKey: PgColumn; raw: PgColumn },
  section: S,
  accountIds: string[],
) {
  const rows = (await db
    .select({ accountId: table.accountId, ibkrKey: table.ibkrKey, raw: table.raw })
    .from(table)
    .where(inArray(table.accountId, accountIds))) as FactRow[];
  return rows.map((r) => ({
    accountId: r.accountId,
    row: parseRawRow(section, r.ibkrKey, r.raw),
  }));
}

function byAccount<T>(rows: { accountId: string; row: T }[], accountId: string): T[] {
  return rows.filter((r) => r.accountId === accountId).map((r) => r.row);
}

/** Lädt die Fakten der Depots und rechnet sie durch den Rechenkern. */
export async function analyzeAccounts(
  db: Executor,
  accountIds: string[],
): Promise<{ analysis: Analysis; ibkrToId: Map<string, string> }> {
  const accounts = await db
    .select()
    .from(schema.brokerAccount)
    .where(inArray(schema.brokerAccount.id, accountIds));

  const [trades, transfers, cash, corporateActions, positions, navs] = await Promise.all([
    loadFacts(db, schema.trade, "Trade", accountIds),
    loadFacts(db, schema.transfer, "Transfer", accountIds),
    loadFacts(db, schema.cashTransaction, "CashTransaction", accountIds),
    loadFacts(db, schema.corporateAction, "CorporateAction", accountIds),
    loadFacts(db, schema.positionSnapshot, "OpenPosition", accountIds),
    loadFacts(db, schema.navSnapshot, "EquitySummaryByReportDateInBase", accountIds),
  ]);

  const conids = [
    ...new Set(
      [...trades, ...positions, ...transfers]
        .map((r) => r.row.conid)
        .filter((c): c is string => c != null),
    ),
  ];
  const instrumentRows = conids.length
    ? await db.select().from(schema.instrument).where(inArray(schema.instrument.conid, conids))
    : [];
  const instruments: Instrument[] = instrumentRows.map((i) => ({
    conid: i.conid,
    assetCategory: i.assetCategory,
    symbol: i.symbol,
    description: i.description,
    currency: i.currency,
    isin: i.isin,
    listingExchange: i.listingExchange,
    multiplier: i.multiplier,
    strike: i.strike,
    expiry: i.expiry,
    putCall: i.putCall,
    underlyingConid: i.underlyingConid,
    underlyingSymbol: i.underlyingSymbol,
    underlyingListingExchange: null,
  }));
  const rates = await db.select().from(schema.fxRate);

  const statements: FlexStatement[] = accounts.map((a, i) => ({
    accountId: a.ibkrAccountId,
    fromDate: null,
    toDate: null,
    whenGenerated: null,
    accountInfo: {
      accountId: a.ibkrAccountId,
      acctAlias: null,
      currency: a.baseCurrency,
      name: a.name,
      accountType: null,
      customerType: null,
      masterName: null,
      dateOpened: a.openedOn,
      dateFunded: null,
      dateClosed: null,
    },
    instruments,
    trades: byAccount(trades, a.id),
    closedLots: [],
    optionEvents: [],
    cashTransactions: byAccount(cash, a.id),
    corporateActions: byAccount(corporateActions, a.id),
    transfers: byAccount(transfers, a.id),
    openPositions: byAccount(positions, a.id),
    navs: byAccount(navs, a.id),
    changeInNav: null,
    // Kurse sind nicht kontobezogen; einmal genügt.
    conversionRates:
      i === 0
        ? rates.map((r) => ({
            reportDate: r.reportDate,
            fromCurrency: r.fromCurrency,
            toCurrency: r.toCurrency,
            rate: r.rate,
            key: `${r.reportDate}|${r.fromCurrency}|${r.toCurrency}`,
            raw: {},
          }))
        : [],
  }));
  const report: FlexReport = {
    queryName: null,
    type: "AF",
    statements,
    unknownFields: {},
    skippedElements: {},
  };
  return {
    analysis: analyze(toCoreInput(report)),
    ibkrToId: new Map(accounts.map((a) => [a.ibkrAccountId, a.id])),
  };
}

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
