import { Decimal } from "decimal.js";
import { daysBetween } from "./dates.ts";
import { byDateTime, type CoreInput, type IsoDate } from "./model.ts";
import type { CurrencyCode } from "./money.ts";

/**
 * Barguthaben je Währung und Währungs-Positionen.
 *
 * Das Barguthaben ergibt sich aus allen Geldbewegungen seit Kontoeröffnung:
 * netCash der Trades in Handelswährung, Devisen-Trades (Basiswährung des
 * Paars per Menge, Gegenwährung per netCash), Cash Transactions und
 * Bargeldüberträge. Es stimmt nur bei vollständiger Historie; der Abgleich
 * mit dem NAV-Cash von IBKR zeigt Lücken.
 */

export function cashBalances(
  input: Pick<CoreInput, "executions" | "cashTransactions" | "cashTransfers">,
  accountId: string,
  asOf?: IsoDate,
): Map<CurrencyCode, Decimal> {
  const out = new Map<CurrencyCode, Decimal>();
  const add = (c: CurrencyCode, v: Decimal) => out.set(c, (out.get(c) ?? new Decimal(0)).plus(v));
  for (const e of input.executions) {
    if (e.accountId !== accountId || (asOf && e.tradeDate > asOf)) continue;
    add(e.instrument.currency, e.netCash);
    if (e.instrument.assetCategory === "CASH") {
      const [baseCcy] = e.instrument.symbol.split(".");
      if (baseCcy && /^[A-Z]{3}$/.test(baseCcy)) add(baseCcy, e.quantity);
    }
  }
  for (const t of input.cashTransactions) {
    if (t.accountId !== accountId || (asOf && t.date > asOf)) continue;
    add(t.currency, t.amount);
  }
  for (const t of input.cashTransfers) {
    if (t.accountId !== accountId || (asOf && t.date > asOf)) continue;
    add(t.currency, t.amount);
  }
  return out;
}

export interface CurrencyPosition {
  accountId: string;
  /** Währungspaar wie bei IBKR, z. B. "EUR.USD". */
  pair: string;
  /** Gegenwährung, in der der Cashflow gezählt wird. */
  currency: CurrencyCode;
  firstDate: IsoDate;
  lastDate: IsoDate;
  spanDays: number;
  trades: number;
  /** Σ netCash aller Umtäusche in der Gegenwährung. */
  cashflow: Decimal;
}

/** Reiter Währungs-Positionen: Devisen-Trades (Asset-Klasse CASH) je Paar. */
export function currencyPositions(input: Pick<CoreInput, "executions">): CurrencyPosition[] {
  const map = new Map<string, CurrencyPosition>();
  for (const e of byDateTime(input.executions)) {
    if (e.instrument.assetCategory !== "CASH") continue;
    const k = `${e.accountId}|${e.instrument.symbol}`;
    const p = map.get(k);
    if (p) {
      p.lastDate = e.tradeDate;
      p.trades += 1;
      p.cashflow = p.cashflow.plus(e.netCash);
      p.spanDays = daysBetween(p.firstDate, p.lastDate);
    } else {
      map.set(k, {
        accountId: e.accountId,
        pair: e.instrument.symbol,
        currency: e.instrument.currency,
        firstDate: e.tradeDate,
        lastDate: e.tradeDate,
        spanDays: 0,
        trades: 1,
        cashflow: e.netCash,
      });
    }
  }
  return [...map.values()].sort((a, b) => (a.lastDate < b.lastDate ? 1 : -1));
}
