import { type Analysis, analyze, type CoreInput, Decimal } from "@vtj/core";
import { type Database, schema } from "@vtj/db";
import {
  confirmAsTrade,
  type FlexReport,
  type FlexStatement,
  type Instrument,
  parseRawRow,
  type RawRowSection,
  toCoreInput,
} from "@vtj/flex";
import { inArray, max } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

/**
 * Lädt die Faktentabellen von Depots und baut daraus die Eingabe des
 * Rechenkerns. Die gespeicherten Rohzeilen (`raw`) laufen durch dieselben
 * Schemas wie beim Import. Genutzt vom Worker (Neuberechnung) und von der
 * Web-App (Anzeige).
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Executor = Database | Tx;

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

export interface LoadedInput {
  input: CoreInput;
  /** IBKR-Konto-ID → interne Depot-ID. */
  ibkrToId: Map<string, string>;
}

/** Lädt die Fakten der Depots als Eingabe des Rechenkerns. */
export async function loadCoreInput(db: Executor, accountIds: string[]): Promise<LoadedInput> {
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
  const [rates, starts, provisional] = await Promise.all([
    db.select().from(schema.fxRate),
    db
      .select({ accountId: schema.campaignStart.accountId, ibkrKey: schema.campaignStart.ibkrKey })
      .from(schema.campaignStart)
      .where(inArray(schema.campaignStart.accountId, accountIds)),
    loadProvisionalTrades(db, accounts),
  ]);
  const latestRate = latestRates(rates);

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
    provisionalTrades: (provisional.get(a.id) ?? []).map((c) =>
      confirmAsTrade(
        c.ibkrKey,
        c.raw,
        rateToBase(latestRate, c.raw.currency ?? a.baseCurrency, a.baseCurrency),
      ),
    ),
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
  const ibkrOf = new Map(accounts.map((a) => [a.id, a.ibkrAccountId]));
  const input = toCoreInput(report);
  const methodOf = new Map(accounts.map((a) => [a.ibkrAccountId, a.lotMethod]));
  input.accounts = input.accounts.map((a) => ({
    ...a,
    lotMethod: methodOf.get(a.accountId) ?? "fifo",
  }));
  input.campaignStarts = starts.flatMap((st) => {
    const accountId = ibkrOf.get(st.accountId);
    return accountId ? [{ accountId, executionKey: st.ibkrKey }] : [];
  });
  return {
    input,
    ibkrToId: new Map(accounts.map((a) => [a.ibkrAccountId, a.id])),
  };
}

type Account = typeof schema.brokerAccount.$inferSelect;

/**
 * Letzter Tag je Depot, den die Tagesabrechnung abdeckt: der neueste Stichtag
 * von Depotwert (Equity Summary) oder offenen Positionen. Handelsbestätigungen
 * bis zu diesem Tag sind durch die Tagesabrechnung ersetzt.
 */
export async function settledUntil(
  db: Executor,
  accountIds: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (accountIds.length === 0) return out;
  const [navs, positions] = await Promise.all([
    db
      .select({ accountId: schema.navSnapshot.accountId, to: max(schema.navSnapshot.reportDate) })
      .from(schema.navSnapshot)
      .where(inArray(schema.navSnapshot.accountId, accountIds))
      .groupBy(schema.navSnapshot.accountId),
    db
      .select({
        accountId: schema.positionSnapshot.accountId,
        to: max(schema.positionSnapshot.reportDate),
      })
      .from(schema.positionSnapshot)
      .where(inArray(schema.positionSnapshot.accountId, accountIds))
      .groupBy(schema.positionSnapshot.accountId),
  ]);
  for (const r of [...navs, ...positions]) {
    if (!r.to) continue;
    const cur = out.get(r.accountId);
    if (!cur || r.to > cur) out.set(r.accountId, r.to);
  }
  return out;
}

/**
 * Handelsbestätigungen je Depot, die nach dem letzten Tag der
 * Tagesabrechnung liegen (vorläufige Ausführungen des laufenden Tages).
 */
async function loadProvisionalTrades(
  db: Executor,
  accounts: Account[],
): Promise<Map<string, FactRow[]>> {
  const out = new Map<string, FactRow[]>();
  if (accounts.length === 0) return out;
  const ids = accounts.map((a) => a.id);
  const [rows, covered] = await Promise.all([
    db
      .select({
        accountId: schema.tradeConfirm.accountId,
        ibkrKey: schema.tradeConfirm.ibkrKey,
        raw: schema.tradeConfirm.raw,
        tradeDate: schema.tradeConfirm.tradeDate,
      })
      .from(schema.tradeConfirm)
      .where(inArray(schema.tradeConfirm.accountId, ids)),
    settledUntil(db, ids),
  ]);
  for (const r of rows) {
    const until = covered.get(r.accountId);
    if (until && r.tradeDate && r.tradeDate <= until) continue;
    out.set(r.accountId, [...(out.get(r.accountId) ?? []), r]);
  }
  return out;
}

type RateRow = { reportDate: string; fromCurrency: string; toCurrency: string; rate: string };

/** Neuester Kurs je Währungspaar. */
function latestRates(rates: readonly RateRow[]): Map<string, RateRow> {
  const out = new Map<string, RateRow>();
  for (const r of rates) {
    const k = `${r.fromCurrency}|${r.toCurrency}`;
    const cur = out.get(k);
    if (!cur || r.reportDate > cur.reportDate) out.set(k, r);
  }
  return out;
}

/**
 * Kurs Handelswährung → Basiswährung für vorläufige Ausführungen: die
 * Bestätigung kennt ihn nicht, also der neueste bekannte Kurs (bis die
 * Tagesabrechnung den Tageskurs liefert).
 */
function rateToBase(latest: Map<string, RateRow>, from: string, to: string): string | null {
  if (from === to) return "1";
  const direct = latest.get(`${from}|${to}`);
  if (direct) return direct.rate;
  const inverse = latest.get(`${to}|${from}`);
  if (inverse && !new Decimal(inverse.rate).isZero()) {
    return new Decimal(1).div(inverse.rate).toString();
  }
  return null;
}

/** Lädt die Fakten der Depots und rechnet sie durch den Rechenkern. */
export async function analyzeAccounts(
  db: Executor,
  accountIds: string[],
): Promise<LoadedInput & { analysis: Analysis }> {
  const loaded = await loadCoreInput(db, accountIds);
  return { ...loaded, analysis: analyze(loaded.input) };
}
