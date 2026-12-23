import { isOption } from "@vtj/core";
import { filterClosedPositions } from "./closed-positions";
import { cashRowLabel, isDividend } from "./dividends";
import { displayDate, fmtDate, fmtTime } from "./format";
import { type CsvValue, csvNumber, orderRefKey, toCsv } from "./journal";
import { EMPTY_TRADE, type Journal, noteKey } from "./journal-db";
import {
  filterCampaigns,
  filterCash,
  filterTradeItems,
  type PositionFilters,
  positionNoteOf,
  strategyNameOf,
  type TradeFilters,
} from "./journal-views";
import type { Portfolio } from "./portfolio";
import {
  applySort,
  CASH_DEFAULT,
  CLOSED_POSITION_DEFAULT,
  cashColumns,
  closedPositionColumns,
  OPEN_POSITION_DEFAULT,
  ORDER_DEFAULT,
  openPositionColumns,
  orderColumns,
  parseSort,
  type SortColumns,
  type SortState,
} from "./sorting";
import { legTotals, lotMethodLabel, ZERO } from "./view-helpers";

/**
 * CSV-Export der Bereiche mit denselben Filtern wie die Seite. Beträge
 * ungerundet in Handelswährung, Zahlen mit Dezimalkomma (Excel, deutsch).
 */

export const EXPORT_VIEWS = ["positionen", "abgeschlossen", "trades", "bar"] as const;
export type ExportView = (typeof EXPORT_VIEWS)[number];

export function isExportView(v: string): v is ExportView {
  return (EXPORT_VIEWS as readonly string[]).includes(v);
}

const ACTION_LABEL = {
  buy: "Buy",
  sell: "Sell",
  expired: "Verfallen",
  assigned: "Zugeteilt",
  exercised: "Ausgeübt",
} as const;

const DIRECTION_LABEL = { open: "eröffnend", close: "schließend", mixed: "beides" } as const;

const date = (d: string | null | undefined) => (d ? fmtDate(d) : "");

export function buildExport(
  view: ExportView,
  p: Portfolio,
  journal: Journal,
  params: TradeFilters & PositionFilters & { sort?: string },
): string {
  const sortBy = <T>(rows: T[], columns: SortColumns<T>, fallback: SortState) =>
    applySort(rows, parseSort(params.sort ?? "", columns, fallback), columns);
  const accountName = new Map(p.selection.accounts.map((a) => [a.ibkrAccountId, a.name]));
  const depot = (id: string) => accountName.get(id) ?? id;

  if (view === "trades") {
    const header = [
      "Datum",
      "Uhrzeit",
      "Depot",
      "Basiswert",
      "Symbol",
      "Art",
      "Put/Call",
      "Strike",
      "Verfall",
      "Aktion",
      "Richtung",
      "Anzahl",
      "Ø Preis",
      "Cashflow",
      "Gebühren",
      "Cashflow pro Aktie",
      "Rendite Teilkapital",
      `Realisiert (${lotMethodLabel(p)})`,
      "Währung",
      "Stimmung",
      "Kommentar",
    ];
    const orders = sortBy(
      filterTradeItems(p, journal, params),
      orderColumns(p, journal),
      ORDER_DEFAULT,
    );
    const rows = orders.map((o): CsvValue[] => {
      if (isDividend(o)) {
        const note = journal.trades.get(noteKey("cash", o.refKey)) ?? EMPTY_TRADE;
        return [
          date(displayDate(o.dateTime, o.date)),
          fmtTime(o.dateTime),
          depot(o.accountId),
          o.symbol,
          o.symbol,
          "STK",
          "",
          "",
          "",
          cashRowLabel(o),
          "",
          "",
          "",
          csvNumber(o.netCash),
          csvNumber(o.tax),
          "",
          "",
          "",
          o.currency,
          note.mood,
          note.comment,
        ];
      }
      const i = o.instrument;
      const note = journal.trades.get(noteKey("order", orderRefKey(o))) ?? EMPTY_TRADE;
      const opt = isOption(i);
      return [
        date(displayDate(o.dateTime, o.date)),
        fmtTime(o.dateTime),
        depot(o.accountId),
        opt ? (i.underlyingSymbol ?? i.symbol.split(/\s+/)[0]) : i.symbol,
        i.symbol,
        i.assetCategory,
        i.putCall ?? "",
        csvNumber(i.strike),
        date(i.expiry),
        ACTION_LABEL[o.action],
        DIRECTION_LABEL[o.direction],
        csvNumber(o.quantity),
        csvNumber(o.avgPrice),
        csvNumber(o.netCash),
        csvNumber(o.commission),
        opt ? csvNumber(o.cashflowPerShare) : "",
        csvNumber(o.yieldOnStrike),
        csvNumber(o.realized),
        i.currency,
        note.mood,
        note.comment,
      ];
    });
    return toCsv(header, rows);
  }

  if (view === "bar") {
    const header = [
      "Datum",
      "Depot",
      "Typ",
      "IBKR-Typ",
      "Betrag",
      "Währung",
      "Beschreibung",
      "Symbol",
      "Stimmung",
      "Kommentar",
    ];
    const cash = sortBy(filterCash(p, journal, params), cashColumns(p), CASH_DEFAULT);
    const rows = cash.map((c): CsvValue[] => [
      date(c.date),
      depot(c.accountId),
      c.cls.label,
      c.type,
      csvNumber(c.amount),
      c.currency,
      c.description,
      c.symbol,
      c.note.mood,
      c.note.comment,
    ]);
    return toCsv(header, rows);
  }

  if (view === "abgeschlossen") {
    const header = [
      "Symbol",
      "Depot",
      "Erster Trade",
      "Letzter Trade",
      "Zeitspanne (Tage)",
      "Trades",
      "Runden",
      "Σ Cashflow",
      "Cashflow Optionen",
      "Cashflow Aktien",
      `Realisiert (${lotMethodLabel(p)})`,
      "Währung",
      "Risikoklasse",
      "Branche",
    ];
    const rows = sortBy(
      filterClosedPositions(p, journal, params),
      closedPositionColumns(p),
      CLOSED_POSITION_DEFAULT,
    ).map((c): CsvValue[] => {
      const note = positionNoteOf(journal, c);
      return [
        c.symbol,
        c.accountIds.map(depot).join(", "),
        date(c.firstDate),
        date(c.lastDate),
        c.holdingDays,
        c.orderCount,
        c.campaignCount,
        csvNumber(c.cashflow.total),
        csvNumber(c.cashflow.options),
        csvNumber(c.cashflow.stocks),
        csvNumber(c.realized),
        c.currency,
        note.riskClass,
        note.sector,
      ];
    });
    return toCsv(header, rows);
  }

  const header = [
    "Symbol",
    "Depot",
    "Aktien",
    "Calls",
    "Puts",
    "Erster Trade",
    "Letzter Trade",
    "Nächster Verfall",
    "Effektiver Einstiegspreis",
    "Ø Kaufwert pro Aktie",
    "Einstand Aktien",
    "Trades",
    "Σ Cashflow",
    "Cashflow Optionen",
    "Cashflow Aktien",
    "Marktwert",
    "Profit",
    "Zusätzlicher Kapitalbedarf",
    "Investiert Long",
    "Investiert Short",
    "Währung",
    "Risikoklasse",
    "Branche",
    "Strategie",
  ];
  const rows = sortBy(
    filterCampaigns(p, journal, "open", params),
    openPositionColumns(p, journal),
    OPEN_POSITION_DEFAULT,
  ).map((c): CsvValue[] => {
    const note = positionNoteOf(journal, c);
    const legs = legTotals(c);
    const qty = (pc: "P" | "C" | null) => legs.find((l) => l.putCall === pc)?.qty ?? ZERO;
    return [
      c.symbol,
      depot(c.accountId),
      csvNumber(qty(null)),
      csvNumber(qty("C")),
      csvNumber(qty("P")),
      date(c.firstDate),
      date(c.lastDate),
      date(c.nextExpiry),
      csvNumber(c.history.effectiveCost),
      csvNumber(c.history.stockNetAvg),
      csvNumber(c.history.stockNetCost),
      c.history.orderCount,
      csvNumber(c.history.cashflow.total),
      csvNumber(c.history.cashflow.options),
      csvNumber(c.history.cashflow.stocks),
      csvNumber(c.marketValue),
      csvNumber(c.history.profit),
      csvNumber(c.bound),
      csvNumber(c.investedLong),
      csvNumber(c.investedShort),
      c.currency,
      note.riskClass,
      note.sector,
      strategyNameOf(journal, c),
    ];
  });
  return toCsv(header, rows);
}
