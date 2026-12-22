import { loadCoreInput } from "@vtj/analysis";
import {
  type Analysis,
  analyze,
  type CoreInput,
  type DailyValue,
  type Decimal,
  type DisplayCurrency,
  externalFlows,
  FxTable,
  type IsoDate,
  isDisplayCurrency,
  type LotMethod,
  navSeries,
  type SeriesContext,
} from "@vtj/core";
import { schema } from "@vtj/db";
import { and, asc, count, eq, inArray, max } from "drizzle-orm";
import { cookies } from "next/headers";
import { cache as requestCache } from "react";
import { db } from "./db";

/**
 * Datenquelle der Oberfläche. Die Faktentabellen der gewählten Depots laufen
 * durch den Rechenkern (`analyze`); das Ergebnis wird je Prozess
 * zwischengespeichert, bis ein neuer Import oder eine Neuberechnung
 * stattgefunden hat.
 */

export const VIEW_COOKIE = "vtj_view";
export const ALL_CURRENCY_COOKIE = "vtj_ccy_all";
export const ALL_ACCOUNTS = "all";

export interface AccountOption {
  id: string;
  ibkrAccountId: string;
  name: string;
  kind: "single" | "master" | "sub";
  baseCurrency: string;
  displayCurrency: DisplayCurrency;
  flexConnectionId: string | null;
  lotMethod: LotMethod;
}

export interface ViewOption {
  key: string;
  label: string;
}

export interface Selection {
  options: ViewOption[];
  key: string | null;
  label: string;
  accounts: AccountOption[];
  /** Gewünschte Anzeigewährung (je Depot gespeichert, für "Alle Depots" im Cookie). */
  currency: DisplayCurrency;
}

export interface Portfolio {
  selection: Selection;
  /** Tatsächliche Anzeigewährung; weicht ab, wenn Kurse fehlen. */
  currency: string;
  currencyFallback: boolean;
  input: CoreInput;
  analysis: Analysis;
  fx: FxTable;
  ctx: SeriesContext;
  series: DailyValue[];
  /** IBKR-Konto-IDs der Ansicht. */
  ibkrIds: Set<string>;
  /** Stichtag der Bewertung: letzter NAV-Tag bzw. letzter Kurs. */
  asOf: IsoDate | null;
  lastUpdate: Date | null;
}

export async function loadAccounts(userId: string): Promise<AccountOption[]> {
  const rows = await db
    .select({
      id: schema.brokerAccount.id,
      ibkrAccountId: schema.brokerAccount.ibkrAccountId,
      name: schema.brokerAccount.name,
      kind: schema.brokerAccount.kind,
      baseCurrency: schema.brokerAccount.baseCurrency,
      displayCurrency: schema.brokerAccount.displayCurrency,
      flexConnectionId: schema.brokerAccount.flexConnectionId,
      lotMethod: schema.brokerAccount.lotMethod,
    })
    .from(schema.brokerAccount)
    .where(eq(schema.brokerAccount.userId, userId))
    .orderBy(asc(schema.brokerAccount.name));
  return rows;
}

/** Wählt die Ansicht aus dem Cookie; ohne gültige Auswahl das erste Depot. */
export function resolveSelection(
  accounts: AccountOption[],
  viewCookie: string | undefined,
  allCurrencyCookie: string | undefined,
): Selection {
  const options: ViewOption[] = accounts.map((a) => ({ key: a.id, label: a.name }));
  if (accounts.length > 1) options.push({ key: ALL_ACCOUNTS, label: "Alle Depots" });
  if (accounts.length === 0) {
    return { options, key: null, label: "Kein Depot verbunden", accounts: [], currency: "EUR" };
  }
  if (viewCookie === ALL_ACCOUNTS && accounts.length > 1) {
    return {
      options,
      key: ALL_ACCOUNTS,
      label: "Alle Depots",
      accounts,
      currency:
        allCurrencyCookie && isDisplayCurrency(allCurrencyCookie) ? allCurrencyCookie : "EUR",
    };
  }
  const account = accounts.find((a) => a.id === viewCookie) ?? accounts[0];
  if (!account) throw new Error("unreachable");
  return {
    options,
    key: account.id,
    label: account.name,
    accounts: [account],
    currency: account.displayCurrency,
  };
}

/** Gewählte Ansicht; je Anfrage nur einmal geladen. */
export const getSelection = requestCache(async (userId: string): Promise<Selection> => {
  const jar = await cookies();
  return resolveSelection(
    await loadAccounts(userId),
    jar.get(VIEW_COOKIE)?.value,
    jar.get(ALL_CURRENCY_COOKIE)?.value,
  );
});

interface CacheEntry {
  version: string;
  value: Omit<Portfolio, "selection" | "currency" | "currencyFallback" | "ctx" | "series">;
}

const globalForCache = globalThis as unknown as { vtjPortfolio?: Map<string, CacheEntry> };
const cache = globalForCache.vtjPortfolio ?? new Map<string, CacheEntry>();
globalForCache.vtjPortfolio = cache;
const CACHE_SIZE = 8;

/** Letzter Abruf der Handelsbestätigungen (vorläufige Trades). */
async function lastConfirms(connectionIds: string[]): Promise<Date | null> {
  if (connectionIds.length === 0) return null;
  const [row] = await db
    .select({ at: max(schema.flexConnection.lastConfirmAt) })
    .from(schema.flexConnection)
    .where(inArray(schema.flexConnection.id, connectionIds));
  return row?.at ?? null;
}

async function lastImport(connectionIds: string[]): Promise<Date | null> {
  if (connectionIds.length === 0) return null;
  const [run] = await db
    .select({ at: max(schema.importRun.finishedAt) })
    .from(schema.importRun)
    .where(
      and(
        inArray(schema.importRun.connectionId, connectionIds),
        eq(schema.importRun.status, "success"),
      ),
    );
  return run?.at ?? null;
}

async function lastRecompute(accountIds: string[]): Promise<Date | null> {
  const [check] = await db
    .select({ at: max(schema.accountCheck.computedAt) })
    .from(schema.accountCheck)
    .where(inArray(schema.accountCheck.accountId, accountIds));
  return check?.at ?? null;
}

/** Stand der manuellen Kampagnenanfänge; ändert sich mit jeder Eingabe. */
async function campaignStartsVersion(accountIds: string[]): Promise<string> {
  const [row] = await db
    .select({ n: count(), at: max(schema.campaignStart.createdAt) })
    .from(schema.campaignStart)
    .where(inArray(schema.campaignStart.accountId, accountIds));
  return `${row?.n ?? 0}@${row?.at?.toISOString() ?? "-"}`;
}

function lastDate(input: CoreInput, ids: Set<string>): IsoDate | null {
  let d: IsoDate | null = null;
  for (const n of input.navs) if (ids.has(n.accountId) && (!d || n.date > d)) d = n.date;
  for (const p of input.openPositions)
    if (ids.has(p.accountId) && (!d || p.reportDate > d)) d = p.reportDate;
  if (!d) for (const r of input.fxRates) if (!d || r.date > d) d = r.date;
  return d;
}

/** Lädt und rechnet die gewählte Ansicht. Null, wenn kein Depot verbunden ist. */
export const getPortfolio = requestCache(async (userId: string): Promise<Portfolio | null> => {
  const selection = await getSelection(userId);
  if (selection.accounts.length === 0) return null;
  const accountIds = selection.accounts.map((a) => a.id).sort();
  const connectionIds = [
    ...new Set(selection.accounts.map((a) => a.flexConnectionId).filter((c) => c != null)),
  ];
  const [imported, recomputed, starts, confirmed] = await Promise.all([
    lastImport(connectionIds),
    lastRecompute(accountIds),
    campaignStartsVersion(accountIds),
    lastConfirms(connectionIds),
  ]);
  const methods = selection.accounts
    .map((a) => `${a.id}:${a.lotMethod}`)
    .sort()
    .join(",");
  const version = `${imported?.toISOString() ?? "-"}|${recomputed?.toISOString() ?? "-"}|${starts}|${methods}|${confirmed?.toISOString() ?? "-"}`;
  const cacheKey = accountIds.join(",");
  let entry = cache.get(cacheKey);
  if (!entry || entry.version !== version) {
    const { input } = await loadCoreInput(db, accountIds);
    const ibkrIds = new Set(selection.accounts.map((a) => a.ibkrAccountId));
    entry = {
      version,
      value: {
        input,
        analysis: analyze(input),
        fx: new FxTable(input.fxRates),
        ibkrIds,
        asOf: lastDate(input, ibkrIds),
        lastUpdate: imported,
      },
    };
    cache.delete(cacheKey);
    cache.set(cacheKey, entry);
    while (cache.size > CACHE_SIZE) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }
  const v = entry.value;
  const asOf = v.asOf ?? new Date().toISOString().slice(0, 10);
  const wanted = selection.currency;
  const convertible = selection.accounts.every(
    (a) => a.baseCurrency === wanted || v.fx.has(a.baseCurrency, wanted, asOf),
  );
  const fallbackCurrency = selection.accounts[0]?.baseCurrency ?? wanted;
  const currency = convertible ? wanted : fallbackCurrency;
  const ctx: SeriesContext = {
    accountIds: [...v.ibkrIds],
    baseCurrency: new Map(selection.accounts.map((a) => [a.ibkrAccountId, a.baseCurrency])),
    currency,
    fx: v.fx,
  };
  const series = navSeries(v.input.navs, externalFlows(v.input), ctx);
  return { ...v, selection, currency, currencyFallback: !convertible, ctx, series };
});

/** Rechnet einen Betrag zum Kurs des Tages in die Anzeigewährung um; null ohne Kurs. */
export function convertSafe(
  p: Pick<Portfolio, "fx" | "currency">,
  amount: Decimal,
  from: string,
  date: IsoDate,
): Decimal | null {
  if (from === p.currency) return amount;
  try {
    return p.fx.apply(amount, from, p.currency, date);
  } catch {
    return null;
  }
}
