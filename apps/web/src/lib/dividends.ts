import { classifyCashTransaction, Decimal, type OrderRow } from "@vtj/core";
import { cashRefKey } from "./journal";
import type { Portfolio } from "./portfolio";

/**
 * Dividenden als Zeilen der Trade-Liste (wie in der Referenz-App): je Depot,
 * Basiswert, Tag und Währung eine Zeile mit Brutto, einbehaltener Quellensteuer
 * und Netto. Stimmung und Kommentar hängen an der ersten Dividendenbuchung,
 * also an derselben Zeile wie im Bereich Bar.
 */
export interface DividendRow {
  kind: "dividend";
  /** Dividende oder Kommissionsanpassung (wie in der Referenz als eigene Zeile). */
  cashKind: "dividend" | "commission";
  key: string;
  /** Journal-Schlüssel der Bar-Buchung (noteKey "cash"). */
  refKey: string;
  accountId: string;
  date: string;
  dateTime: string;
  symbol: string;
  conid: string | null;
  currency: string;
  gross: Decimal;
  /** Quellensteuer (negativ). */
  tax: Decimal;
  netCash: Decimal;
  description: string | null;
}

export type TradeItem = OrderRow | DividendRow;

export function isDividend(item: TradeItem): item is DividendRow {
  return (item as DividendRow).kind === "dividend";
}

export function cashRowLabel(d: DividendRow): string {
  return d.cashKind === "commission" ? "Kommissionsanpassung" : "Dividende";
}

const ZERO = new Decimal(0);

export function dividendRows(p: Portfolio): DividendRow[] {
  const rows = new Map<string, DividendRow>();
  const taxes: { group: string; amount: Decimal }[] = [];
  const groupOf = (t: {
    accountId: string;
    conid: string | null;
    symbol: string | null;
    date: string;
    currency: string;
  }) => `${t.accountId}|${t.conid ?? t.symbol ?? ""}|${t.date}|${t.currency}`;
  for (const t of p.input.cashTransactions) {
    if (!p.ibkrIds.has(t.accountId)) continue;
    const category = classifyCashTransaction(t.type, t.amount).category;
    const group = groupOf(t);
    if (category === "tax" && (t.conid || t.symbol)) {
      taxes.push({ group, amount: t.amount });
      continue;
    }
    if (category === "commission-adjustment" && (t.conid || t.symbol)) {
      rows.set(`fee|${t.key}`, {
        kind: "dividend",
        cashKind: "commission",
        key: `fee:${t.accountId}|${t.key}`,
        refKey: cashRefKey(t.accountId, t.key),
        accountId: t.accountId,
        date: t.date,
        dateTime: t.dateTime,
        symbol: t.symbol ?? t.description ?? "Kommissionsanpassung",
        conid: t.conid,
        currency: t.currency,
        gross: t.amount,
        tax: ZERO,
        netCash: ZERO,
        description: t.description,
      });
      continue;
    }
    if (category !== "dividend") continue;
    const row = rows.get(group);
    if (row) {
      row.gross = row.gross.plus(t.amount);
      continue;
    }
    rows.set(group, {
      kind: "dividend",
      cashKind: "dividend",
      key: `div:${group}`,
      refKey: cashRefKey(t.accountId, t.key),
      accountId: t.accountId,
      date: t.date,
      dateTime: t.dateTime,
      symbol: t.symbol ?? t.description ?? "Dividende",
      conid: t.conid,
      currency: t.currency,
      gross: t.amount,
      tax: ZERO,
      netCash: ZERO,
      description: t.description,
    });
  }
  for (const t of taxes) {
    const row = rows.get(t.group);
    if (row) row.tax = row.tax.plus(t.amount);
  }
  for (const r of rows.values()) r.netCash = r.gross.plus(r.tax);
  return [...rows.values()];
}
