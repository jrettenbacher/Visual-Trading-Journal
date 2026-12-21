import { Decimal } from "decimal.js";
import { classifyCashTransaction } from "./cash-types.ts";
import { type Grouping, periodKey } from "./dates.ts";
import type { FifoResult } from "./fifo.ts";
import { type CoreInput, isOption } from "./model.ts";
import { type OptionKindStats, optionStats } from "./option-stats.ts";
import { groupOrders } from "./orders.ts";
import {
  type DailyValue,
  externalFlows,
  isInternalTo,
  type PerformanceRow,
  performanceByPeriod,
  type SeriesContext,
  toDisplay,
} from "./performance.ts";

/**
 * Tabelle von Rendite & Cashflow: eine Zeile je Zeitraum mit Depotwert,
 * Rendite, Cashflows, realisierten Ergebnissen, Erträgen, Kosten,
 * Geldbewegungen und Optionsstatistik, alles in der Anzeigewährung mit dem
 * Kurs des jeweiligen Tages.
 */

export interface PeriodReportRow extends PerformanceRow {
  trades: number;
  cashflow: {
    options: Decimal;
    puts: Decimal;
    calls: Decimal;
    /** Gekaufte Optionen (Abflüsse). */
    optionsBought: Decimal;
    /** Verkaufte Optionen (Zuflüsse). */
    optionsSold: Decimal;
    stocks: Decimal;
    other: Decimal;
    total: Decimal;
  };
  /** Cashflow Optionen / NLV zu Beginn des Zeitraums. */
  optionYield: Decimal | null;
  /**
   * Realisiert nach FIFO. Optionen, Aktien und Andere mit dem Kurs des
   * Schließungstags; `currency` ist der Rest bis zum Ergebnis in Basiswährung
   * (implizite Währungsumwandlungen: der Einstand wurde zum Kurs der Eröffnung
   * umgerechnet). Summe = Optionen + Aktien + Währung + Andere.
   */
  realized: {
    options: Decimal;
    stocks: Decimal;
    currency: Decimal;
    other: Decimal;
    total: Decimal;
  };
  dividends: Decimal;
  taxes: Decimal;
  /** Kommissionen aus Trades plus Gebühren aus Cash Transactions (negativ). */
  fees: Decimal;
  feesPerTrade: Decimal | null;
  interestPaid: Decimal;
  interestReceived: Decimal;
  flows: Decimal;
  deposits: Decimal;
  withdrawals: Decimal;
  transfersIn: Decimal;
  transfersOut: Decimal;
  optionStats: OptionKindStats[];
}

const ZERO = new Decimal(0);

function emptyRow(p: PerformanceRow): PeriodReportRow {
  return {
    ...p,
    trades: 0,
    cashflow: {
      options: ZERO,
      puts: ZERO,
      calls: ZERO,
      optionsBought: ZERO,
      optionsSold: ZERO,
      stocks: ZERO,
      other: ZERO,
      total: ZERO,
    },
    optionYield: null,
    realized: { options: ZERO, stocks: ZERO, currency: ZERO, other: ZERO, total: ZERO },
    dividends: ZERO,
    taxes: ZERO,
    fees: ZERO,
    feesPerTrade: null,
    interestPaid: ZERO,
    interestReceived: ZERO,
    deposits: ZERO,
    withdrawals: ZERO,
    transfersIn: ZERO,
    transfersOut: ZERO,
    optionStats: [],
  };
}

export function periodReport(params: {
  input: CoreInput;
  fifo: FifoResult;
  series: readonly DailyValue[];
  ctx: SeriesContext;
  grouping: Grouping;
}): PeriodReportRow[] {
  const { input, fifo, series, ctx, grouping } = params;
  const ids = new Set(ctx.accountIds);
  const base = (accountId: string, fxRateToBase: Decimal | null) => {
    const c = ctx.baseCurrency.get(accountId);
    return c ? { currency: c, fxRateToBase } : undefined;
  };

  const rows = new Map<string, PeriodReportRow>();
  for (const p of performanceByPeriod(series, grouping)) rows.set(p.period, emptyRow(p));
  const rowFor = (date: string): PeriodReportRow => {
    const key = periodKey(date, grouping);
    let r = rows.get(key);
    if (!r) {
      r = emptyRow({
        period: key,
        from: date,
        to: date,
        navStart: ZERO,
        navEnd: ZERO,
        change: ZERO,
        flows: ZERO,
        changeExFlows: ZERO,
        twr: ZERO,
      });
      rows.set(key, r);
    }
    return r;
  };

  // Trades: Cashflow und Gebühren je Order.
  const executions = input.executions.filter(
    (e) => ids.has(e.accountId) && e.instrument.assetCategory !== "CASH",
  );
  for (const o of groupOrders(executions)) {
    const r = rowFor(o.date);
    r.trades += 1;
    let net = ZERO;
    let fee = ZERO;
    for (const e of o.executions) {
      const b = base(e.accountId, e.fxRateToBase);
      net = net.plus(toDisplay(ctx, e.netCash, e.instrument.currency, e.tradeDate, b));
      fee = fee.plus(
        toDisplay(ctx, e.commission.plus(e.taxes), e.instrument.currency, e.tradeDate, b),
      );
    }
    r.fees = r.fees.plus(fee);
    if (isOption(o.instrument)) {
      r.cashflow.options = r.cashflow.options.plus(net);
      if (o.instrument.putCall === "P") r.cashflow.puts = r.cashflow.puts.plus(net);
      else r.cashflow.calls = r.cashflow.calls.plus(net);
      if (net.isNegative()) r.cashflow.optionsBought = r.cashflow.optionsBought.plus(net);
      else r.cashflow.optionsSold = r.cashflow.optionsSold.plus(net);
    } else if (o.instrument.assetCategory === "STK" || o.instrument.assetCategory === "ETF") {
      r.cashflow.stocks = r.cashflow.stocks.plus(net);
    } else {
      r.cashflow.other = r.cashflow.other.plus(net);
    }
    r.cashflow.total = r.cashflow.total.plus(net);
  }

  // Realisiert (FIFO): Ergebnis in Handelswährung mit dem Kurs des
  // Schließungstags, dazu der Währungsanteil bis zum Ergebnis in Basiswährung.
  for (const c of fifo.closings) {
    if (!ids.has(c.accountId)) continue;
    const r = rowFor(c.closeDate);
    const b = ctx.baseCurrency.get(c.accountId);
    const local = toDisplay(
      ctx,
      c.realized,
      c.instrument.currency,
      c.closeDate,
      base(c.accountId, c.fxRateToBase),
    );
    const total = !b
      ? local
      : b === ctx.currency
        ? c.realizedBase
        : ctx.fx.apply(c.realizedBase, b, ctx.currency, c.closeDate);
    if (isOption(c.instrument)) r.realized.options = r.realized.options.plus(local);
    else if (c.instrument.assetCategory === "STK" || c.instrument.assetCategory === "ETF")
      r.realized.stocks = r.realized.stocks.plus(local);
    else r.realized.other = r.realized.other.plus(local);
    r.realized.currency = r.realized.currency.plus(total.minus(local));
    r.realized.total = r.realized.total.plus(total);
  }

  // Erträge und Kosten aus Cash Transactions.
  for (const t of input.cashTransactions) {
    if (!ids.has(t.accountId)) continue;
    const r = rowFor(t.date);
    const v = toDisplay(ctx, t.amount, t.currency, t.date, base(t.accountId, t.fxRateToBase));
    switch (classifyCashTransaction(t.type, t.amount).category) {
      case "dividend":
        r.dividends = r.dividends.plus(v);
        break;
      case "tax":
        r.taxes = r.taxes.plus(v);
        break;
      case "fee":
      case "commission-adjustment":
        r.fees = r.fees.plus(v);
        break;
      case "interest-received":
        r.interestReceived = r.interestReceived.plus(v);
        break;
      case "interest-paid":
        r.interestPaid = r.interestPaid.plus(v);
        break;
      default:
        break;
    }
  }

  // Geldbewegungen ohne interne Überträge der Ansicht.
  for (const f of externalFlows(input)) {
    if (!ids.has(f.accountId) || isInternalTo(f, ids)) continue;
    const r = rowFor(f.date);
    const v = toDisplay(
      ctx,
      f.amount.amount,
      f.amount.currency,
      f.date,
      base(f.accountId, f.fxRateToBase),
    );
    if (f.kind === "deposit") r.deposits = r.deposits.plus(v);
    else if (f.kind === "withdrawal") r.withdrawals = r.withdrawals.plus(v);
    else if (f.kind === "transfer-in") r.transfersIn = r.transfersIn.plus(v);
    else r.transfersOut = r.transfersOut.plus(v);
  }

  const closings = fifo.closings.filter((c) => ids.has(c.accountId));
  for (const r of rows.values()) {
    r.feesPerTrade = r.trades > 0 ? r.fees.div(r.trades) : null;
    r.optionYield = r.navStart.gt(0) ? r.cashflow.options.div(r.navStart) : null;
    r.optionStats = optionStats(
      closings.filter((c) => periodKey(c.closeDate, grouping) === r.period),
    );
  }
  return [...rows.values()].sort((a, b) =>
    a.period < b.period ? 1 : a.period > b.period ? -1 : 0,
  );
}
