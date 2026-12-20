import { Decimal } from "decimal.js";
import type { ExecutionEffect } from "./fifo.ts";
import {
  byDateTime,
  type Execution,
  type InstrumentRef,
  type IsoDate,
  type IsoDateTime,
  isOption,
} from "./model.ts";

/**
 * Trade-Liste: Teilausführungen derselben Order werden zu einer Zeile
 * zusammengefasst (Summe der Anzahl, gewichteter Durchschnittspreis, Summe
 * der Gebühren). FIFO rechnet weiter auf Ebene der einzelnen Ausführungen.
 */

export type TradeAction = "buy" | "sell" | "expired" | "assigned" | "exercised";
export type TradeDirection = "open" | "close" | "mixed";

export interface OrderRow {
  /** Stabiler Schlüssel: `accountId|orderId` bzw. ibkr_key der Einzelbuchung. */
  key: string;
  accountId: string;
  orderId: string | null;
  instrument: InstrumentRef;
  dateTime: IsoDateTime;
  date: IsoDate;
  action: TradeAction;
  direction: TradeDirection;
  quantity: Decimal;
  /** Mit |Anzahl| gewichteter Durchschnittspreis. */
  avgPrice: Decimal;
  proceeds: Decimal;
  commission: Decimal;
  netCash: Decimal;
  executions: Execution[];
  /** Order wurde in mehreren Teilausführungen gefüllt. */
  partial: boolean;
  /** Realisiert (FIFO, Handelswährung). */
  realized: Decimal;
  realizedBase: Decimal;
  ibkrRealized: Decimal | null;
  /** Gebühr je Aktie = |Gebühr| / (|Anzahl| × Multiplikator). */
  commissionPerShare: Decimal | null;
  /** Cashflow pro Aktie = netCash / (|Anzahl| × Multiplikator); null ohne Geldfluss. */
  cashflowPerShare: Decimal | null;
  /** Rendite Teilkapital = Cashflow pro Aktie / Strike (nur Optionen). */
  yieldOnStrike: Decimal | null;
  /** Verknüpfte Zeile einer Zuteilung bzw. Ausübung (Option ↔ Aktie). */
  linkedKey: string | null;
}

export function actionOf(e: Execution): TradeAction {
  if (e.notes.includes("Ep")) return "expired";
  if (e.notes.includes("A")) return "assigned";
  if (e.notes.includes("Ex")) return "exercised";
  return e.quantity.isNegative() ? "sell" : "buy";
}

const ZERO = new Decimal(0);

export function groupOrders(
  executions: readonly Execution[],
  effects?: ReadonlyMap<string, ExecutionEffect>,
): OrderRow[] {
  const groups = new Map<string, Execution[]>();
  for (const e of byDateTime(executions)) {
    const k = e.orderId ? `${e.accountId}|${e.orderId}|${e.instrument.conid}` : e.key;
    const g = groups.get(k) ?? [];
    g.push(e);
    groups.set(k, g);
  }

  const rows: OrderRow[] = [];
  for (const [k, execs] of groups) {
    const first = execs[0];
    if (!first) continue;
    const quantity = execs.reduce((a, e) => a.plus(e.quantity), ZERO);
    const absQty = execs.reduce((a, e) => a.plus(e.quantity.abs()), ZERO);
    const avgPrice = absQty.isZero()
      ? ZERO
      : execs.reduce((a, e) => a.plus(e.price.times(e.quantity.abs())), ZERO).div(absQty);
    const proceeds = execs.reduce((a, e) => a.plus(e.proceeds), ZERO);
    const commission = execs.reduce((a, e) => a.plus(e.commission), ZERO);
    const netCash = execs.reduce((a, e) => a.plus(e.netCash), ZERO);

    let closed = ZERO;
    let opened = ZERO;
    let realized = ZERO;
    let realizedBase = ZERO;
    let ibkr: Decimal | null = null;
    for (const e of execs) {
      const eff = effects?.get(e.key);
      if (eff) {
        closed = closed.plus(eff.closed);
        opened = opened.plus(eff.opened);
        realized = realized.plus(eff.realized);
        realizedBase = realizedBase.plus(eff.realizedBase);
      }
      if (e.ibkrRealized) ibkr = (ibkr ?? ZERO).plus(e.ibkrRealized);
    }
    let direction: TradeDirection;
    if (effects) {
      direction = closed.gt(0) && opened.gt(0) ? "mixed" : closed.gt(0) ? "close" : "open";
    } else {
      const oc = first.openClose ?? "";
      direction =
        oc.includes("C") && oc.includes("O") ? "mixed" : oc.includes("C") ? "close" : "open";
    }

    const shares = absQty.times(first.instrument.multiplier);
    const hasCash = !netCash.isZero();
    const cps = hasCash && shares.gt(0) ? netCash.div(shares) : null;
    const strike = first.instrument.strike;
    rows.push({
      key: k,
      accountId: first.accountId,
      orderId: first.orderId,
      instrument: first.instrument,
      dateTime: first.dateTime,
      date: first.tradeDate,
      action: actionOf(first),
      direction,
      quantity,
      avgPrice,
      proceeds,
      commission,
      netCash,
      executions: execs,
      partial: execs.length > 1,
      realized,
      realizedBase,
      ibkrRealized: ibkr,
      commissionPerShare:
        shares.gt(0) && !commission.isZero() ? commission.abs().div(shares) : null,
      cashflowPerShare: cps,
      yieldOnStrike: cps && isOption(first.instrument) && strike?.gt(0) ? cps.div(strike) : null,
      linkedKey: null,
    });
  }
  linkAssignments(rows);
  return rows.sort((a, b) => (a.dateTime < b.dateTime ? 1 : a.dateTime > b.dateTime ? -1 : 0));
}

/** Verknüpft die Options- und die Aktienseite einer Zuteilung bzw. Ausübung. */
function linkAssignments(rows: OrderRow[]): void {
  const stockLegs = rows.filter(
    (r) => !isOption(r.instrument) && (r.action === "assigned" || r.action === "exercised"),
  );
  const used = new Set<string>();
  for (const opt of rows) {
    if (!isOption(opt.instrument)) continue;
    if (opt.action !== "assigned" && opt.action !== "exercised") continue;
    const match = stockLegs.find(
      (s) =>
        !used.has(s.key) &&
        s.accountId === opt.accountId &&
        s.date === opt.date &&
        s.instrument.conid === opt.instrument.underlyingConid,
    );
    if (match) {
      used.add(match.key);
      opt.linkedKey = match.key;
      match.linkedKey = opt.key;
    }
  }
}
