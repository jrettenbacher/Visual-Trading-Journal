import { type Campaign, Decimal } from "@vtj/core";
import { type ClosedPosition, convertedCashflow } from "./closed-positions";
import { isDividend, type TradeItem } from "./dividends";
import { orderRefKey } from "./journal";
import { EMPTY_TRADE, type Journal, noteKey } from "./journal-db";
import type { filterCash } from "./journal-views";
import { positionNoteOf, strategyNameOf } from "./journal-views";
import { convertSafe, type Portfolio } from "./portfolio";
import { instrumentLabel, markOf, ZERO } from "./view-helpers";

/**
 * Sortierung der Tabellen über den Suchparameter `sort` ("profit" aufsteigend,
 * "-profit" absteigend). Seiten und CSV-Export sortieren mit denselben
 * Spalten, damit der Export die Reihenfolge der Seite hat. Leere Werte stehen
 * immer am Ende. Beträge in Fremdwährung werden zum Vergleich in die
 * Anzeigewährung umgerechnet.
 */

export type SortDir = "asc" | "desc";
export interface SortState {
  key: string;
  dir: SortDir;
}

export type SortValue = Decimal | number | string | null | undefined;
export type SortColumns<T> = Record<string, (row: T) => SortValue>;

export function parseSort(raw: string, columns: object, fallback: SortState): SortState {
  const desc = raw.startsWith("-");
  const key = desc ? raw.slice(1) : raw;
  if (!key || !Object.hasOwn(columns, key)) return fallback;
  return { key, dir: desc ? "desc" : "asc" };
}

export function sortParam(s: SortState): string {
  return s.dir === "desc" ? `-${s.key}` : s.key;
}

const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

function compare(a: SortValue, b: SortValue): number {
  if (a instanceof Decimal && b instanceof Decimal) return a.cmp(b);
  if (typeof a === "number" && typeof b === "number") return a - b;
  return collator.compare(String(a), String(b));
}

const empty = (v: SortValue) => v == null || v === "";

/** Stabil sortiert; leere Werte am Ende, gleich in beide Richtungen. */
export function applySort<T>(rows: readonly T[], state: SortState, columns: SortColumns<T>): T[] {
  const get = columns[state.key];
  if (!get) return [...rows];
  const sign = state.dir === "desc" ? -1 : 1;
  return rows
    .map((row, i) => ({ row, i, v: get(row) }))
    .sort((a, b) => {
      if (empty(a.v) || empty(b.v)) {
        if (empty(a.v) && empty(b.v)) return a.i - b.i;
        return empty(a.v) ? 1 : -1;
      }
      return compare(a.v, b.v) * sign || a.i - b.i;
    })
    .map((x) => x.row);
}

function conv(p: Portfolio, v: Decimal | null | undefined, from: string, date: string) {
  return v == null ? null : convertSafe(p, v, from, date);
}

// ---- Offene und abgeschlossene Positionen -------------------------------

function legQuantity(c: Campaign): Decimal {
  return c.legs.reduce((a, l) => a.plus(l.quantity.abs()), ZERO);
}

export function openPositionColumns(p: Portfolio, journal: Journal): SortColumns<Campaign> {
  const asOf = p.asOf ?? "9999-12-31";
  const at = (c: Campaign, v: Decimal | null) => conv(p, v, c.currency, asOf);
  return {
    symbol: (c) => c.symbol,
    anzahl: (c) => legQuantity(c),
    letzter: (c) => c.lastDateTime,
    verfall: (c) => c.nextExpiry,
    einstieg: (c) => c.history.effectiveCost,
    kaufwert: (c) => (c.history.stockNetCost == null ? null : at(c, c.history.stockNetCost)),
    trades: (c) => c.history.orderCount,
    cashflow: (c) => at(c, c.history.cashflow.total),
    wert: (c) => at(c, markOf(p, c)?.value ?? null),
    profit: (c) => at(c, c.history.profit),
    kapitalbedarf: (c) => at(c, c.bound),
    investiert: (c) => at(c, c.investedLong.plus(c.investedShort)),
    risiko: (c) => positionNoteOf(journal, c).riskClass,
    branche: (c) => positionNoteOf(journal, c).sector,
    strategie: (c) => strategyNameOf(journal, c),
  };
}

export const OPEN_POSITION_DEFAULT: SortState = { key: "symbol", dir: "asc" };

export function closedPositionColumns(p: Portfolio): SortColumns<ClosedPosition> {
  return {
    symbol: (c) => c.symbol,
    letzter: (c) => c.lastDateTime,
    erster: (c) => c.firstDateTime,
    cashflow: (c) => convertedCashflow(p, c, "total"),
    trades: (c) => c.orderCount,
    dauer: (c) => c.holdingDays,
  };
}

export const CLOSED_POSITION_DEFAULT: SortState = { key: "cashflow", dir: "desc" };

// ---- Trades -------------------------------------------------------------

/** Spalten der Trade-Liste; Dividendenzeilen sortieren mit, wo sie Werte haben. */
export function orderColumns(p: Portfolio, journal: Journal): SortColumns<TradeItem> {
  const note = (o: TradeItem) =>
    (isDividend(o)
      ? journal.trades.get(noteKey("cash", o.refKey))
      : journal.trades.get(noteKey("order", orderRefKey(o)))) ?? EMPTY_TRADE;
  const currency = (o: TradeItem) => (isDividend(o) ? o.currency : o.instrument.currency);
  const ccy = (o: TradeItem, v: Decimal | null) => conv(p, v, currency(o), o.date);
  return {
    symbol: (o) => (isDividend(o) ? o.symbol : instrumentLabel(o)),
    datum: (o) => o.dateTime,
    aktion: (o) => (isDividend(o) ? o.cashKind : o.action),
    anzahl: (o) => (isDividend(o) ? null : o.quantity),
    cashflow: (o) => ccy(o, o.netCash),
    gebuehren: (o) => (isDividend(o) ? null : ccy(o, o.commission)),
    rendite: (o) => (isDividend(o) ? null : o.yieldOnStrike),
    realisiert: (o) => (isDividend(o) || o.realized.isZero() ? null : ccy(o, o.realized)),
    stimmung: (o) => note(o).mood,
    kommentar: (o) => note(o).comment,
  };
}

export const ORDER_DEFAULT: SortState = { key: "datum", dir: "desc" };

// ---- Bar ----------------------------------------------------------------

type CashRow = ReturnType<typeof filterCash>[number];

export function cashColumns(p: Portfolio): SortColumns<CashRow> {
  return {
    datum: (r) => r.dateTime,
    typ: (r) => r.cls.label,
    cashflow: (r) => conv(p, r.amount, r.currency, r.date),
    beschreibung: (r) => r.description,
    symbol: (r) => r.symbol,
    stimmung: (r) => r.note.mood,
    kommentar: (r) => r.note.comment,
  };
}

export const CASH_DEFAULT: SortState = { key: "datum", dir: "desc" };
