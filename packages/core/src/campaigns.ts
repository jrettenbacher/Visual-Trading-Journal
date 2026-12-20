import { Decimal } from "decimal.js";
import { capitalByUnderlying, holdingsFromLots } from "./capital.ts";
import { daysBetween } from "./dates.ts";
import type { FifoResult } from "./fifo.ts";
import {
  byDateTime,
  type Execution,
  type InstrumentRef,
  type IsoDate,
  type IsoDateTime,
  isOption,
  type PositionTransfer,
  type SplitInput,
  underlyingKey,
  underlyingSymbol,
} from "./model.ts";
import { type OptionKindStats, optionStats } from "./option-stats.ts";

/**
 * Kampagne: alle Trades eines Basiswerts in einem Konto von der Eröffnung,
 * bis Aktien und Optionen auf null stehen. Wird der Basiswert danach erneut
 * gehandelt, beginnt eine neue Kampagne.
 */

export interface CampaignLeg {
  instrument: InstrumentRef;
  quantity: Decimal;
  /** Einstand der offenen Lots in Handelswährung (Long positiv, Short negativ). */
  cost: Decimal;
}

export interface Campaign {
  /** Stabil: `accountId|underlyingKey|ersterZeitpunkt`. */
  id: string;
  accountId: string;
  underlyingKey: string;
  symbol: string;
  currency: string;
  status: "open" | "closed";
  firstDateTime: IsoDateTime;
  lastDateTime: IsoDateTime;
  firstDate: IsoDate;
  lastDate: IsoDate;
  /** Letzter minus erster Trade in Tagen. */
  holdingDays: number;
  executionKeys: string[];
  /** Anzahl Orders (Teilausführungen zählen einmal). */
  orderCount: number;
  /** Summe der Netto-Cashflows nach Gebühren in Handelswährung. */
  cashflow: { total: Decimal; options: Decimal; stocks: Decimal };
  realized: Decimal;
  realizedBase: Decimal;
  optionStats: OptionKindStats[];
  /** Offene Bestände (nur bei offener Kampagne). */
  legs: CampaignLeg[];
  stock: {
    quantity: Decimal;
    cost: Decimal;
    /** Ø Kaufwert = Einstand / Aktienanzahl. */
    avgCost: Decimal | null;
    /** (Einstand − Summe Netto-Prämien der Kampagne) / Aktienanzahl. */
    effectiveCost: Decimal | null;
  };
  nextExpiry: IsoDate | null;
  /** Zusätzlicher Kapitalbedarf durch ungedeckte Short-Optionen. */
  bound: Decimal;
  investedLong: Decimal;
  investedShort: Decimal;
  /** Marktwert der offenen Bestände (Handelswährung), falls Kurse vorliegen. */
  marketValue: Decimal | null;
  /** Σ Cashflow + Marktwert. */
  profit: Decimal | null;
}

const ZERO = new Decimal(0);

interface Ev {
  key: string;
  accountId: string;
  instrument: InstrumentRef;
  dateTime: IsoDateTime;
  quantity: Decimal;
  execution: Execution | null;
}

export function buildCampaigns(params: {
  executions: readonly Execution[];
  transfers?: readonly PositionTransfer[];
  splits?: readonly SplitInput[];
  fifo: FifoResult;
  /** positionValue je `accountId|conid` in Handelswährung (z. B. aus Open Positions). */
  marks?: ReadonlyMap<string, Decimal>;
}): Campaign[] {
  const events: Ev[] = byDateTime([
    ...params.executions.map((e) => ({
      key: e.key,
      accountId: e.accountId,
      instrument: e.instrument,
      dateTime: e.dateTime,
      quantity: e.quantity,
      execution: e,
    })),
    ...(params.transfers ?? []).map((t) => ({
      key: t.key,
      accountId: t.accountId,
      instrument: t.instrument,
      dateTime: t.dateTime,
      quantity: t.quantity,
      execution: null,
    })),
    ...(params.splits ?? []).map((sp) => ({
      key: sp.key,
      accountId: sp.accountId,
      instrument: sp.instrument,
      dateTime: sp.dateTime,
      quantity: sp.quantity,
      execution: null,
    })),
  ]);

  interface Draft {
    accountId: string;
    underlyingKey: string;
    symbol: string;
    currency: string;
    events: Ev[];
    qty: Map<string, Decimal>;
    closed: boolean;
  }
  // Split mit neuer conid: Die Kampagne läuft unter der neuen conid weiter.
  const alias = new Map<string, string>();
  const groups = new Map<string, SplitInput[]>();
  for (const sp of params.splits ?? []) {
    const k = `${sp.accountId}|${sp.actionId ?? sp.date}`;
    groups.set(k, [...(groups.get(k) ?? []), sp]);
  }
  for (const rows of groups.values()) {
    const from = rows.find((r) => r.quantity.isNegative() && !isOption(r.instrument));
    const to = rows.find((r) => !r.quantity.isNegative() && !isOption(r.instrument));
    if (from && to && from.instrument.conid !== to.instrument.conid) {
      alias.set(from.instrument.conid, to.instrument.conid);
    }
  }
  const resolve = (key: string): string => {
    let k = key;
    for (let i = 0; i < 10 && alias.has(k); i++) k = alias.get(k) ?? k;
    return k;
  };

  const current = new Map<string, Draft>();
  const drafts: Draft[] = [];

  // Ereignisse mit gleichem Zeitpunkt (z. B. Zuteilung: Option schließt,
  // Aktie öffnet) gehören zusammen; erst danach wird auf null geprüft.
  let batch: Draft[] = [];
  let batchTime: string | null = null;
  const settle = () => {
    for (const d of batch) {
      if (d.closed) continue;
      if ([...d.qty.values()].every((q) => q.isZero())) {
        d.closed = true;
        current.delete(`${d.accountId}|${d.underlyingKey}`);
      }
    }
    batch = [];
  };

  for (const ev of events) {
    if (ev.instrument.assetCategory === "CASH") continue;
    if (ev.dateTime !== batchTime) {
      settle();
      batchTime = ev.dateTime;
    }
    const uk = resolve(underlyingKey(ev.instrument));
    const k = `${ev.accountId}|${uk}`;
    let d = current.get(k);
    if (!d) {
      d = {
        accountId: ev.accountId,
        underlyingKey: uk,
        symbol: underlyingSymbol(ev.instrument),
        currency: ev.instrument.currency,
        events: [],
        qty: new Map(),
        closed: false,
      };
      current.set(k, d);
      drafts.push(d);
    }
    if (!isOption(ev.instrument)) d.symbol = ev.instrument.symbol;
    d.events.push(ev);
    const c = ev.instrument.conid;
    d.qty.set(c, (d.qty.get(c) ?? ZERO).plus(ev.quantity));
    if (!batch.includes(d)) batch.push(d);
  }
  settle();

  const closingsByKey = new Map<string, FifoResult["closings"]>();
  for (const c of params.fifo.closings) {
    const list = closingsByKey.get(c.closeKey) ?? [];
    list.push(c);
    closingsByKey.set(c.closeKey, list);
  }
  const capital = new Map(
    capitalByUnderlying(holdingsFromLots(params.fifo.openLots)).map((u) => [
      `${u.accountId}|${u.underlyingKey}`,
      u,
    ]),
  );

  return drafts.map((d): Campaign => {
    const first = d.events[0];
    const last = d.events[d.events.length - 1];
    if (!first || !last) throw new Error("leere Kampagne");
    let options = ZERO;
    let stocks = ZERO;
    let realized = ZERO;
    let realizedBase = ZERO;
    const orders = new Set<string>();
    const closings: FifoResult["closings"] = [];
    for (const ev of d.events) {
      const e = ev.execution;
      if (!e) continue;
      if (isOption(e.instrument)) options = options.plus(e.netCash);
      else stocks = stocks.plus(e.netCash);
      orders.add(e.orderId ? `${e.accountId}|${e.orderId}|${e.instrument.conid}` : e.key);
      for (const c of closingsByKey.get(e.key) ?? []) {
        closings.push(c);
        realized = realized.plus(c.realized);
        realizedBase = realizedBase.plus(c.realizedBase);
      }
    }

    const open = !d.closed;
    const legs: CampaignLeg[] = [];
    if (open) {
      const byConid = new Map<string, CampaignLeg>();
      for (const lot of params.fifo.openLots) {
        if (lot.accountId !== d.accountId || underlyingKey(lot.instrument) !== d.underlyingKey)
          continue;
        const leg = byConid.get(lot.instrument.conid);
        if (leg) {
          leg.quantity = leg.quantity.plus(lot.quantity);
          leg.cost = leg.cost.plus(lot.cost);
        } else {
          byConid.set(lot.instrument.conid, {
            instrument: lot.instrument,
            quantity: lot.quantity,
            cost: lot.cost,
          });
        }
      }
      legs.push(...[...byConid.values()].filter((l) => !l.quantity.isZero()));
    }

    const stockLegs = legs.filter((l) => !isOption(l.instrument));
    const shares = stockLegs.reduce((a, l) => a.plus(l.quantity), ZERO);
    const stockCost = stockLegs.reduce((a, l) => a.plus(l.cost), ZERO);
    const expiries = legs
      .map((l) => l.instrument.expiry)
      .filter((x): x is string => x != null)
      .sort();

    const cap = open ? capital.get(`${d.accountId}|${d.underlyingKey}`) : undefined;
    let marketValue: Decimal | null = null;
    if (open && params.marks) {
      marketValue = ZERO;
      for (const l of legs) {
        const mv = params.marks.get(`${d.accountId}|${l.instrument.conid}`);
        if (mv == null) {
          marketValue = null;
          break;
        }
        marketValue = marketValue.plus(mv);
      }
    } else if (!open) {
      marketValue = ZERO;
    }
    const total = options.plus(stocks);

    return {
      id: `${d.accountId}|${d.underlyingKey}|${first.dateTime}`,
      accountId: d.accountId,
      underlyingKey: d.underlyingKey,
      symbol: d.symbol,
      currency: d.currency,
      status: open ? "open" : "closed",
      firstDateTime: first.dateTime,
      lastDateTime: last.dateTime,
      firstDate: first.dateTime.slice(0, 10),
      lastDate: last.dateTime.slice(0, 10),
      holdingDays: daysBetween(first.dateTime.slice(0, 10), last.dateTime.slice(0, 10)),
      executionKeys: d.events.map((e) => e.key),
      orderCount: orders.size,
      cashflow: { total, options, stocks },
      realized,
      realizedBase,
      optionStats: optionStats(closings),
      legs,
      stock: {
        quantity: shares,
        cost: stockCost,
        avgCost: shares.isZero() ? null : stockCost.div(shares),
        effectiveCost: shares.isZero() ? null : stockCost.minus(options).div(shares),
      },
      nextExpiry: expiries[0] ?? null,
      bound: cap?.bound ?? ZERO,
      investedLong: cap?.invested ?? ZERO,
      investedShort: cap?.byType["asset-short"] ?? ZERO,
      marketValue,
      profit: marketValue == null ? null : total.plus(marketValue),
    };
  });
}
