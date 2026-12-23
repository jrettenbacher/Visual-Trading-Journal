import { type Campaign, Decimal, isOption } from "@vtj/core";
import type { OptionStat } from "@/components/ui";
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
}

export function assignmentKey(ibkrAccountId: string, underlyingKey: string): string {
  return `${ibkrAccountId}|${underlyingKey}`;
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
