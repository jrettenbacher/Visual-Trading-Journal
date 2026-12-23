import { type Campaign, classifyCashTransaction, type OrderRow } from "@vtj/core";
import { cashRowLabel, dividendRows, type TradeItem } from "./dividends";
import {
  cashRefKey,
  choiceOptions,
  matchesChoice,
  matchesMood,
  orderRefKey,
  RISK_CLASS_SUGGESTIONS,
  SECTOR_SUGGESTIONS,
  UNASSIGNED,
  UNASSIGNED_LABEL,
} from "./journal";
import { EMPTY_POSITION, EMPTY_TRADE, type Journal, noteKey } from "./journal-db";
import type { Portfolio } from "./portfolio";
import { matchesStrategy, strategyIdOf } from "./strategies";
import { instrumentLabel, matches } from "./view-helpers";

/**
 * Gemeinsame Auswahl der Zeilen für Seiten und CSV-Export, damit der Export
 * genau das enthält, was die Seite mit denselben Filtern zeigt.
 */

export interface TradeFilters {
  q: string;
  stimmung: string;
  kommentar: string;
  /** Trade-Liste: "" alles, "trades" nur Orders, "dividenden" nur Dividenden. */
  art?: string;
}

export const KIND_FILTERS = [
  { value: "", label: "Trades und Dividenden" },
  { value: "trades", label: "nur Trades" },
  { value: "dividenden", label: "nur Dividenden" },
] as const;

/** Trade-Liste: Orders und Dividenden mit denselben Filtern. */
export function filterTradeItems(p: Portfolio, journal: Journal, f: TradeFilters): TradeItem[] {
  const orders = f.art === "dividenden" ? [] : filterOrders(p, journal, f);
  const cashRows = dividendRows(p).filter((d) => {
    // "nur Trades": Kommissionsanpassungen gehören zu den Trades
    if (f.art === "trades" && d.cashKind === "dividend") return false;
    if (f.art === "dividenden" && d.cashKind !== "dividend") return false;
    const note = journal.trades.get(noteKey("cash", d.refKey)) ?? EMPTY_TRADE;
    return (
      matchesMood(f.stimmung, note.mood) &&
      matchesComment(f.kommentar, note.comment) &&
      matches(f.q, d.symbol, d.description, cashRowLabel(d), note.comment)
    );
  });
  return [...orders, ...cashRows];
}

export interface PositionFilters {
  q: string;
  risiko: string;
  branche: string;
  /** ID der Strategie, "-" = nicht zugeordnet. */
  strategie?: string;
}

export const COMMENT_FILTERS = [
  { value: "", label: "alle Kommentare" },
  { value: "mit", label: "mit Kommentar" },
  { value: "ohne", label: "ohne Kommentar" },
] as const;

function matchesComment(filter: string, comment: string | null): boolean {
  if (filter === "mit") return !!comment;
  if (filter === "ohne") return !comment;
  return true;
}

export function filterOrders(p: Portfolio, journal: Journal, f: TradeFilters): OrderRow[] {
  return p.analysis.orders.filter((o) => {
    if (!p.ibkrIds.has(o.accountId) || o.instrument.assetCategory === "CASH") return false;
    const note = journal.trades.get(noteKey("order", orderRefKey(o))) ?? EMPTY_TRADE;
    return (
      matchesMood(f.stimmung, note.mood) &&
      matchesComment(f.kommentar, note.comment) &&
      matches(
        f.q,
        o.instrument.symbol,
        o.instrument.underlyingSymbol,
        instrumentLabel(o),
        note.comment,
      )
    );
  });
}

export function filterCash(p: Portfolio, journal: Journal, f: TradeFilters) {
  return p.input.cashTransactions
    .filter((c) => p.ibkrIds.has(c.accountId))
    .map((c) => {
      const refKey = cashRefKey(c.accountId, c.key);
      return {
        ...c,
        refKey,
        cls: classifyCashTransaction(c.type, c.amount),
        note: journal.trades.get(noteKey("cash", refKey)) ?? EMPTY_TRADE,
      };
    })
    .filter(
      (c) =>
        matchesMood(f.stimmung, c.note.mood) &&
        matchesComment(f.kommentar, c.note.comment) &&
        matches(f.q, c.cls.label, c.type, c.description, c.symbol, c.note.comment),
    )
    .sort((a, b) => (a.dateTime < b.dateTime ? 1 : a.dateTime > b.dateTime ? -1 : 0));
}

export function positionNoteOf(journal: Journal, c: Pick<Campaign, "underlyingKey">) {
  return journal.positions.get(c.underlyingKey) ?? EMPTY_POSITION;
}

export function filterCampaigns(
  p: Portfolio,
  journal: Journal,
  status: Campaign["status"],
  f: PositionFilters,
): Campaign[] {
  return p.analysis.campaigns.filter((c) => {
    if (!p.ibkrIds.has(c.accountId) || c.status !== status) return false;
    const note = positionNoteOf(journal, c);
    return (
      matchesChoice(f.risiko, note.riskClass) &&
      matchesChoice(f.branche, note.sector) &&
      matchesStrategy(f.strategie, journal.strategies, c) &&
      matches(f.q, c.symbol, note.riskClass, note.sector)
    );
  });
}

/** Auswahl für Risikoklasse bzw. Branche: Vorschläge plus eigene Werte. */
export function journalChoices(journal: Journal) {
  const notes = [...journal.positions.values()];
  return {
    riskClasses: choiceOptions(
      RISK_CLASS_SUGGESTIONS,
      notes.map((n) => n.riskClass),
    ),
    sectors: choiceOptions(
      SECTOR_SUGGESTIONS,
      notes.map((n) => n.sector),
    ),
  };
}

export function choiceFilterOptions(all: string, values: string[]) {
  return [
    { value: "", label: all },
    { value: UNASSIGNED, label: UNASSIGNED_LABEL },
    ...values.map((v) => ({ value: v, label: v })),
  ];
}

/** Auswahl für den Filter "Strategie". */
export function strategyFilterOptions(journal: Journal) {
  return [
    { value: "", label: "alle Strategien" },
    { value: UNASSIGNED, label: UNASSIGNED_LABEL },
    ...journal.strategies.strategies.map((s) => ({ value: s.id, label: s.name })),
  ];
}

/** Name der Strategie einer Kampagne; null ohne Zuordnung. */
export function strategyNameOf(
  journal: Journal,
  c: Pick<Campaign, "accountId" | "underlyingKey" | "firstDate">,
): string | null {
  const id = strategyIdOf(journal.strategies, c);
  return journal.strategies.strategies.find((s) => s.id === id)?.name ?? null;
}
