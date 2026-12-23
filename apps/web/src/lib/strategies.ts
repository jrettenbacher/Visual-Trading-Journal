import { type Campaign, Decimal, isOption, periodKey } from "@vtj/core";
import type { OptionStat } from "@/components/ui";
import type { GridPlan } from "./grid-check";
import { UNASSIGNED } from "./journal";
import { convertSafe, type Portfolio } from "./portfolio";
import { mergeOptionStats } from "./view-helpers";

/**
 * Strategien: Zuordnung je Depot und Basiswert und Auswertung über alle
 * gewählten Depots. Reine Funktionen ohne Datenbank.
 */

export interface Strategy {
  id: string;
  name: string;
  summary: string | null;
  docUrl: string | null;
}

export interface StrategyAssignment {
  strategyId: string;
  ibkrAccountId: string;
  underlyingKey: string;
  symbol: string;
  /** Nur Kampagnen, die ab diesem Tag begannen; null = alle. */
  since: string | null;
}

export interface StrategyBook {
  /** Nach Name sortiert. */
  strategies: Strategy[];
  /** Schlüssel `assignmentKey()`. */
  assignments: Map<string, StrategyAssignment>;
  /** Grid-Pläne nach Beginn aufsteigend, Schlüssel `gridKey()`. */
  grids: Map<string, GridPlan[]>;
}

export function assignmentKey(ibkrAccountId: string, underlyingKey: string): string {
  return `${ibkrAccountId}|${underlyingKey}`;
}

export function gridKey(strategyId: string, ibkrAccountId: string, underlyingKey: string): string {
  return `${strategyId}|${assignmentKey(ibkrAccountId, underlyingKey)}`;
}

type CampaignRef = Pick<Campaign, "accountId" | "underlyingKey" | "firstDate">;

/** Strategie einer Kampagne; null, wenn keine zugeordnet ist oder sie vor `since` begann. */
export function strategyIdOf(book: StrategyBook, c: CampaignRef): string | null {
  const a = book.assignments.get(assignmentKey(c.accountId, c.underlyingKey));
  if (!a || (a.since && c.firstDate < a.since)) return null;
  return a.strategyId;
}

/** Filter "Strategie": leer = alle, "-" = nicht zugeordnet, sonst die ID. */
export function matchesStrategy(filter: string | undefined, book: StrategyBook, c: CampaignRef) {
  if (!filter) return true;
  const id = strategyIdOf(book, c);
  return filter === UNASSIGNED ? id == null : id === filter;
}

export function campaignsOfStrategy(
  p: Pick<Portfolio, "analysis" | "ibkrIds">,
  book: StrategyBook,
  strategyId: string,
): Campaign[] {
  return p.analysis.campaigns.filter(
    (c) => p.ibkrIds.has(c.accountId) && strategyIdOf(book, c) === strategyId,
  );
}

export interface StrategySummary {
  open: number;
  closed: number;
  accountIds: string[];
  /** Beträge in Anzeigewährung. */
  cashflow: { total: Decimal; options: Decimal; stocks: Decimal };
  /** Σ Cashflow plus Marktwert der offenen Bestände. */
  profit: Decimal;
  /** true, wenn Kurse oder Wechselkurse fehlen und Beträge deshalb unvollständig sind. */
  incomplete: boolean;
  bound: Decimal;
  /** Einstand der offenen Aktien. */
  stockCost: Decimal;
  year: string;
  /** Netto-Prämien aller Optionen im laufenden Jahr, inklusive Kosten für Absicherungen. */
  yearPremium: Decimal;
  /** yearPremium / stockCost; null ohne offene Aktien. */
  cashflowYield: Decimal | null;
  optionStats: OptionStat[];
}

const ZERO = new Decimal(0);

/**
 * Kennzahlen einer Strategie. Abgeschlossene Kampagnen zählen zum Kurs ihres
 * letzten Tages, offene zum Stichtag, Prämien zum Kurs ihres Handelstags.
 */
export function summarizeStrategy(
  p: Pick<Portfolio, "input" | "asOf" | "fx" | "currency">,
  campaigns: readonly Campaign[],
  today: string,
): StrategySummary {
  const asOf = p.asOf ?? today;
  const year = asOf.slice(0, 4);
  let incomplete = false;
  const conv = (v: Decimal | null, from: string, date: string) => {
    const r = v == null ? null : convertSafe(p, v, from, date);
    if (r == null) incomplete = true;
    return r ?? ZERO;
  };
  const cashflow = { total: ZERO, options: ZERO, stocks: ZERO };
  let profit = ZERO;
  let bound = ZERO;
  let stockCost = ZERO;
  const keys = new Set<string>();
  for (const c of campaigns) {
    const isOpen = c.status === "open";
    const date = isOpen ? asOf : c.lastDate;
    for (const part of ["total", "options", "stocks"] as const) {
      cashflow[part] = cashflow[part].plus(conv(c.cashflow[part], c.currency, date));
    }
    profit = profit.plus(conv(isOpen ? c.profit : c.cashflow.total, c.currency, date));
    if (isOpen) {
      bound = bound.plus(conv(c.bound, c.currency, date));
      stockCost = stockCost.plus(conv(c.stock.cost, c.currency, date));
    }
    for (const k of c.executionKeys) keys.add(`${c.accountId}|${k}`);
  }
  let yearPremium = ZERO;
  for (const e of p.input.executions) {
    if (!e.tradeDate.startsWith(year) || !isOption(e.instrument)) continue;
    if (!keys.has(`${e.accountId}|${e.key}`)) continue;
    yearPremium = yearPremium.plus(conv(e.netCash, e.instrument.currency, e.tradeDate));
  }
  return {
    open: campaigns.filter((c) => c.status === "open").length,
    closed: campaigns.filter((c) => c.status === "closed").length,
    accountIds: [...new Set(campaigns.map((c) => c.accountId))].sort(),
    cashflow,
    profit,
    incomplete,
    bound,
    stockCost,
    year,
    yearPremium,
    cashflowYield: stockCost.gt(0) ? yearPremium.div(stockCost) : null,
    optionStats: mergeOptionStats(campaigns.map((c) => c.optionStats)),
  };
}

export interface MonthResult {
  /** JJJJ-MM. */
  month: string;
  /** Netto-Prämien aller Optionen nach Handelstag, inklusive gekaufter Absicherungen. */
  premium: Decimal;
  /** Realisierte Ergebnisse nach Schließungstag. */
  shortOptions: Decimal;
  longOptions: Decimal;
  stocks: Decimal;
  /** Beendete Optionstrades (Schließungen) und davon mit Gewinn. */
  trades: number;
  wins: number;
  gains: Decimal;
  losses: Decimal;
}

export const winRate = (m: Pick<MonthResult, "trades" | "wins">) =>
  m.trades > 0 ? new Decimal(m.wins).div(m.trades) : null;
/** Gewinne / Verluste; null ohne Verluste. */
export const profitFactor = (m: Pick<MonthResult, "gains" | "losses">) =>
  m.losses.gt(0) ? m.gains.div(m.losses) : null;

/** Monatsübersicht einer Strategie in Anzeigewährung, neuester Monat zuerst. */
export function monthlyResults(
  p: Pick<Portfolio, "input" | "analysis" | "fx" | "currency">,
  campaigns: readonly Campaign[],
): { months: MonthResult[]; total: MonthResult; incomplete: boolean } {
  let incomplete = false;
  const conv = (v: Decimal, from: string, date: string) => {
    const r = convertSafe(p, v, from, date);
    if (r == null) incomplete = true;
    return r ?? ZERO;
  };
  const empty = (month: string): MonthResult => ({
    month,
    premium: ZERO,
    shortOptions: ZERO,
    longOptions: ZERO,
    stocks: ZERO,
    trades: 0,
    wins: 0,
    gains: ZERO,
    losses: ZERO,
  });
  const months = new Map<string, MonthResult>();
  const total = empty("");
  const rows = (date: string) => {
    const key = periodKey(date, "month");
    const row = months.get(key) ?? empty(key);
    months.set(key, row);
    return [row, total];
  };
  const keys = new Set(campaigns.flatMap((c) => c.executionKeys.map((k) => `${c.accountId}|${k}`)));
  for (const e of p.input.executions) {
    if (!isOption(e.instrument) || !keys.has(`${e.accountId}|${e.key}`)) continue;
    const v = conv(e.netCash, e.instrument.currency, e.tradeDate);
    for (const r of rows(e.tradeDate)) r.premium = r.premium.plus(v);
  }
  // Eine Schließung kann mehrere Lots abbauen; für die Trefferquote zählt sie einmal.
  const trades = new Map<string, { date: string; realized: Decimal }>();
  for (const c of p.analysis.fifo.closings) {
    const key = `${c.accountId}|${c.closeKey}`;
    if (!keys.has(key)) continue;
    const v = conv(c.realized, c.instrument.currency, c.closeDate);
    const part = !isOption(c.instrument)
      ? "stocks"
      : c.side === "short"
        ? "shortOptions"
        : "longOptions";
    for (const r of rows(c.closeDate)) r[part] = r[part].plus(v);
    if (part === "stocks") continue;
    const t = trades.get(key) ?? { date: c.closeDate, realized: ZERO };
    t.realized = t.realized.plus(v);
    trades.set(key, t);
  }
  for (const { date, realized } of trades.values()) {
    for (const r of rows(date)) {
      r.trades += 1;
      if (realized.gt(0)) {
        r.wins += 1;
        r.gains = r.gains.plus(realized);
      } else r.losses = r.losses.minus(realized);
    }
  }
  return {
    months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
    total,
    incomplete,
  };
}
