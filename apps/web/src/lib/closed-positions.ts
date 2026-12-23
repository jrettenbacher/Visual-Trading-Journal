import { type Campaign, Decimal, daysBetween } from "@vtj/core";
import type { OptionStat } from "@/components/ui";
import { matchesChoice } from "./journal";
import type { Journal } from "./journal-db";
import { type PositionFilters, positionNoteOf } from "./journal-views";
import { convertSafe, type Portfolio } from "./portfolio";
import { matchesStrategy } from "./strategies";
import { matches, mergeOptionStats } from "./view-helpers";

/**
 * Abgeschlossene Positionen: eine Zeile je Basiswert. Alle geschlossenen
 * Kampagnen des Basiswerts (über alle gewählten Depots) werden zusammengefasst:
 * erster und letzter Trade, Cashflow gesamt/Optionen/Aktien, Anzahl Trades mit
 * Zeitspanne und Optionsstatistik. Basiswerte, die in der Ansicht noch eine
 * offene Kampagne haben, stehen nur unter den offenen Positionen.
 */
export interface ClosedPosition {
  /** underlyingKey; stabil für Auswahl und Links. */
  id: string;
  underlyingKey: string;
  symbol: string;
  currency: string;
  firstDateTime: string;
  lastDateTime: string;
  firstDate: string;
  lastDate: string;
  /** Tage vom ersten bis zum letzten Trade. */
  holdingDays: number;
  orderCount: number;
  /** Anzahl Kampagnen (Runden von der Eröffnung bis null). */
  campaignCount: number;
  accountIds: string[];
  /** Summen in Handelswährung. */
  cashflow: { total: Decimal; options: Decimal; stocks: Decimal };
  realized: Decimal;
  hasStock: boolean;
  optionStats: OptionStat[];
  campaigns: Campaign[];
}

const ZERO = new Decimal(0);

/** Fasst geschlossene Kampagnen je Basiswert zusammen; offene Basiswerte fallen weg. */
export function consolidateClosed(campaigns: readonly Campaign[]): ClosedPosition[] {
  const open = new Set(campaigns.filter((c) => c.status === "open").map((c) => c.underlyingKey));
  const groups = new Map<string, Campaign[]>();
  for (const c of campaigns) {
    if (c.status !== "closed" || open.has(c.underlyingKey)) continue;
    groups.set(c.underlyingKey, [...(groups.get(c.underlyingKey) ?? []), c]);
  }
  return [...groups.entries()].map(([underlyingKey, list]) => {
    const byFirst = [...list].sort((a, b) => (a.firstDateTime < b.firstDateTime ? -1 : 1));
    const byLast = [...list].sort((a, b) => (a.lastDateTime < b.lastDateTime ? -1 : 1));
    const first = byFirst[0] as Campaign;
    const last = byLast[byLast.length - 1] as Campaign;
    const sum = (f: (c: Campaign) => Decimal) => list.reduce((s, c) => s.plus(f(c)), ZERO);
    return {
      id: underlyingKey,
      underlyingKey,
      symbol: last.symbol,
      currency: last.currency,
      firstDateTime: first.firstDateTime,
      lastDateTime: last.lastDateTime,
      firstDate: first.firstDate,
      lastDate: last.lastDate,
      holdingDays: daysBetween(first.firstDate, last.lastDate),
      orderCount: list.reduce((n, c) => n + c.orderCount, 0),
      campaignCount: list.length,
      accountIds: [...new Set(list.map((c) => c.accountId))].sort(),
      cashflow: {
        total: sum((c) => c.cashflow.total),
        options: sum((c) => c.cashflow.options),
        stocks: sum((c) => c.cashflow.stocks),
      },
      realized: sum((c) => c.realized),
      hasStock: list.some((c) => !c.cashflow.stocks.isZero() || c.stock.quantity.gt(0)),
      optionStats: mergeOptionStats(list.map((c) => c.optionStats)),
      campaigns: byFirst,
    };
  });
}

/** Cashflow in Anzeigewährung: jede Kampagne zum Kurs ihres letzten Tages. */
export function convertedCashflow(
  p: Portfolio,
  row: ClosedPosition,
  part: keyof ClosedPosition["cashflow"],
): Decimal {
  return row.campaigns.reduce(
    (s, c) => s.plus(convertSafe(p, c.cashflow[part], c.currency, c.lastDate) ?? ZERO),
    ZERO,
  );
}

/** Abgeschlossene Positionen der Ansicht mit den Filtern der Seite. */
export function filterClosedPositions(
  p: Portfolio,
  journal: Journal,
  f: PositionFilters,
): ClosedPosition[] {
  const rows = consolidateClosed(p.analysis.campaigns.filter((c) => p.ibkrIds.has(c.accountId)));
  return rows.filter((r) => {
    const note = positionNoteOf(journal, r);
    return (
      matchesChoice(f.risiko, note.riskClass) &&
      matchesChoice(f.branche, note.sector) &&
      r.campaigns.some((c) => matchesStrategy(f.strategie, journal.strategies, c)) &&
      matches(f.q, r.symbol, note.riskClass, note.sector)
    );
  });
}
