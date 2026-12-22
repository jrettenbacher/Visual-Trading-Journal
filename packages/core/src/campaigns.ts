import { Decimal } from "decimal.js";
import { capitalByUnderlying, holdingsFromLots } from "./capital.ts";
import { daysBetween } from "./dates.ts";
import type { FifoResult } from "./fifo.ts";
import {
  byDateTime,
  type CampaignStart,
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
 *
 * Der Nutzer kann zusätzlich bei einer Order eine neue Kampagne beginnen
 * lassen ("Hier neue Position beginnen"). Noch offene Bestände wandern dann
 * zum Einstand in die neue Kampagne: Die alte Kampagne gilt als zum Einstand
 * verkauft, die neue als zum Einstand gekauft. Die Summe beider Kampagnen
 * bleibt dadurch gleich.
 */

export interface CampaignLeg {
  instrument: InstrumentRef;
  quantity: Decimal;
  /** Einstand der offenen Lots in Handelswährung (Long positiv, Short negativ). */
  cost: Decimal;
}

export interface CampaignHistory {
  firstDateTime: IsoDateTime;
  firstDate: IsoDate;
  /** Anzahl Runden (Kampagnen) in der Historie, diese eingeschlossen. */
  campaignCount: number;
  orderCount: number;
  cashflow: { total: Decimal; options: Decimal; stocks: Decimal };
  realized: Decimal;
  /** Realisierte Ergebnisse aus Aktien (ohne Optionen) über alle Runden. */
  realizedStocks: Decimal;
  /**
   * Ø Kaufwert der offenen Aktien wie in der Referenz: Einstand der offenen
   * Aktien − realisierte Aktienergebnisse der Historie (Gewinne senken ihn,
   * Verluste erhöhen ihn). null ohne Aktien.
   */
  stockNetCost: Decimal | null;
  /** stockNetCost je Aktie. */
  stockNetAvg: Decimal | null;
  optionStats: OptionKindStats[];
  /** Σ Cashflow der Historie + Marktwert der offenen Bestände. */
  profit: Decimal | null;
  /**
   * Effektiver Einstiegspreis je Aktie = −Σ Cashflow der Historie / Aktien.
   * Ohne Aktien, aber mit Short Puts: Break-even bei Zuteilung =
   * Ø Strike der Short Puts − Σ Cashflow je Einheit (Kontrakte × Multiplikator).
   */
  effectiveCost: Decimal | null;
  /** true, wenn effectiveCost der Break-even bei Zuteilung ist (keine Aktien). */
  effectiveIfAssigned: boolean;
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
  /** Vom Nutzer begonnen ("Hier neue Position beginnen"). */
  manualStart: boolean;
  /**
   * Summen über die Historie des Basiswerts im Depot bis einschließlich dieser
   * Kampagne: alle vorherigen Runden ab dem letzten manuellen Beginn ("Hier
   * neue Position beginnen"), sonst ab dem ersten Trade.
   */
  history: CampaignHistory;
  /** Bestände, die beim manuellen Beginn zum Einstand übernommen wurden. */
  carriedIn: CampaignLeg[];
  /** Bestände, die an die folgende (manuell begonnene) Kampagne übergingen. */
  carriedOut: CampaignLeg[];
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
  /** Vom Nutzer gesetzte Kampagnenanfänge. */
  starts?: readonly CampaignStart[];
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
    instruments: Map<string, InstrumentRef>;
    closed: boolean;
    manualStart: boolean;
    carriedIn: CampaignLeg[];
    carriedOut: CampaignLeg[];
  }
  const starts = new Set((params.starts ?? []).map((s) => `${s.accountId}|${s.executionKey}`));
  const lots = lotHistories(params.fifo);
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
    if (d && starts.has(`${ev.accountId}|${ev.key}`) && d.events.some((e) => e.execution)) {
      // Manueller Beginn: offene Bestände zum Einstand in die neue Kampagne.
      const prev = d;
      const carried: CampaignLeg[] = [];
      for (const [conid, quantity] of prev.qty) {
        const instrument = prev.instruments.get(conid);
        if (quantity.isZero() || !instrument) continue;
        carried.push({
          instrument,
          quantity,
          cost: costAt(lots, prev.accountId, conid, ev.dateTime, false),
        });
      }
      prev.carriedOut = carried;
      prev.closed = true;
      d = {
        accountId: prev.accountId,
        underlyingKey: prev.underlyingKey,
        symbol: prev.symbol,
        currency: prev.currency,
        events: [],
        qty: new Map(carried.map((l) => [l.instrument.conid, l.quantity])),
        instruments: new Map(carried.map((l) => [l.instrument.conid, l.instrument])),
        closed: false,
        manualStart: true,
        carriedIn: carried,
        carriedOut: [],
      };
      current.set(k, d);
      drafts.push(d);
    }
    if (!d) {
      d = {
        accountId: ev.accountId,
        underlyingKey: uk,
        symbol: underlyingSymbol(ev.instrument),
        currency: ev.instrument.currency,
        events: [],
        qty: new Map(),
        instruments: new Map(),
        closed: false,
        manualStart: false,
        carriedIn: [],
        carriedOut: [],
      };
      current.set(k, d);
      drafts.push(d);
    }
    if (!isOption(ev.instrument)) d.symbol = ev.instrument.symbol;
    d.events.push(ev);
    const c = ev.instrument.conid;
    d.qty.set(c, (d.qty.get(c) ?? ZERO).plus(ev.quantity));
    d.instruments.set(c, ev.instrument);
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

  const closingsOf = new Map<string, FifoResult["closings"]>();
  const built = drafts.map((d): Omit<Campaign, "history"> => {
    const first = d.events[0];
    const last = d.events[d.events.length - 1];
    if (!first || !last) throw new Error("leere Kampagne");
    // Übernommene Bestände gelten als zum Einstand gekauft bzw. abgegebene
    // als zum Einstand verkauft (Einstand: Long positiv, Short negativ).
    let options = ZERO;
    let stocks = ZERO;
    for (const l of d.carriedIn) {
      if (isOption(l.instrument)) options = options.minus(l.cost);
      else stocks = stocks.minus(l.cost);
    }
    for (const l of d.carriedOut) {
      if (isOption(l.instrument)) options = options.plus(l.cost);
      else stocks = stocks.plus(l.cost);
    }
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
    const id = `${d.accountId}|${d.underlyingKey}|${first.dateTime}`;
    closingsOf.set(id, closings);

    return {
      id,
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
      manualStart: d.manualStart,
      carriedIn: d.carriedIn,
      carriedOut: d.carriedOut,
    };
  });
  return withHistory(built, closingsOf);
}

/** Ergänzt jede Kampagne um die Summen ihrer Historie (siehe Campaign.history). */
function withHistory(
  campaigns: Omit<Campaign, "history">[],
  closingsOf: ReadonlyMap<string, FifoResult["closings"]>,
): Campaign[] {
  const chains = new Map<string, Omit<Campaign, "history">[]>();
  for (const c of campaigns) {
    const k = `${c.accountId}|${c.underlyingKey}`;
    chains.set(k, [...(chains.get(k) ?? []), c]);
  }
  const history = new Map<string, CampaignHistory>();
  for (const chain of chains.values()) {
    chain.sort((a, b) => (a.firstDateTime < b.firstDateTime ? -1 : 1));
    let start = 0;
    chain.forEach((c, i) => {
      if (c.manualStart) start = i;
      const part = chain.slice(start, i + 1);
      const sum = (f: (x: Omit<Campaign, "history">) => Decimal) =>
        part.reduce((a, x) => a.plus(f(x)), ZERO);
      const total = sum((x) => x.cashflow.total);
      const first = part[0] ?? c;
      const realizedStocks = part
        .flatMap((x) => closingsOf.get(x.id) ?? [])
        .filter((cl) => !isOption(cl.instrument))
        .reduce((a, cl) => a.plus(cl.realized), ZERO);
      const hasShares = c.status === "open" && !c.stock.quantity.isZero();
      const stockNetCost = hasShares ? c.stock.cost.minus(realizedStocks) : null;
      history.set(c.id, {
        firstDateTime: first.firstDateTime,
        firstDate: first.firstDate,
        campaignCount: part.length,
        orderCount: part.reduce((n, x) => n + x.orderCount, 0),
        cashflow: {
          total,
          options: sum((x) => x.cashflow.options),
          stocks: sum((x) => x.cashflow.stocks),
        },
        realized: sum((x) => x.realized),
        realizedStocks,
        stockNetCost,
        stockNetAvg: stockNetCost == null ? null : stockNetCost.div(c.stock.quantity),
        optionStats: optionStats(part.flatMap((x) => closingsOf.get(x.id) ?? [])),
        profit: c.marketValue == null ? null : total.plus(c.marketValue),
        ...effectiveCost(c, total),
      });
    });
  }
  return campaigns.map((c) => ({ ...c, history: history.get(c.id) as CampaignHistory }));
}

function effectiveCost(
  c: Omit<Campaign, "history">,
  total: Decimal,
): Pick<CampaignHistory, "effectiveCost" | "effectiveIfAssigned"> {
  if (c.status !== "open") return { effectiveCost: null, effectiveIfAssigned: false };
  if (c.stock.quantity.gt(0)) {
    return { effectiveCost: total.neg().div(c.stock.quantity), effectiveIfAssigned: false };
  }
  if (!c.stock.quantity.isZero()) return { effectiveCost: null, effectiveIfAssigned: false };
  let units = ZERO;
  let strikes = ZERO;
  for (const l of c.legs) {
    if (!isOption(l.instrument) || l.instrument.putCall !== "P" || !l.quantity.isNegative()) {
      continue;
    }
    const n = l.quantity.abs().times(l.instrument.multiplier);
    units = units.plus(n);
    strikes = strikes.plus((l.instrument.strike ?? ZERO).times(n));
  }
  if (units.isZero()) return { effectiveCost: null, effectiveIfAssigned: false };
  return { effectiveCost: strikes.minus(total).div(units), effectiveIfAssigned: true };
}

/** Verlauf eines Lots: ursprünglicher Einstand und Teilschließungen. */
interface LotHistory {
  accountId: string;
  conid: string;
  openDateTime: IsoDateTime;
  cost: Decimal;
  closings: { dateTime: IsoDateTime; cost: Decimal }[];
}

function lotHistories(fifo: FifoResult): Map<string, LotHistory[]> {
  const byKey = new Map<string, LotHistory>();
  const get = (accountId: string, conid: string, openKey: string, openDateTime: IsoDateTime) => {
    const k = `${accountId}|${conid}|${openKey}`;
    let h = byKey.get(k);
    if (!h) {
      h = { accountId, conid, openDateTime, cost: ZERO, closings: [] };
      byKey.set(k, h);
    }
    return h;
  };
  for (const lot of fifo.openLots) {
    const h = get(lot.accountId, lot.instrument.conid, lot.openKey, lot.openDateTime);
    h.cost = h.cost.plus(lot.cost);
  }
  for (const c of fifo.closings) {
    const h = get(c.accountId, c.instrument.conid, c.openKey, c.openDateTime);
    h.cost = h.cost.plus(c.cost);
    h.closings.push({ dateTime: c.closeDateTime, cost: c.cost });
  }
  const out = new Map<string, LotHistory[]>();
  for (const h of byKey.values()) {
    const k = `${h.accountId}|${h.conid}`;
    out.set(k, [...(out.get(k) ?? []), h]);
  }
  return out;
}

/**
 * Einstand der offenen Lots einer conid zu einem Zeitpunkt: vor dem Zeitpunkt
 * (`inclusive = false`) bzw. einschließlich aller Geschäfte zu diesem Zeitpunkt.
 */
function costAt(
  lots: Map<string, LotHistory[]>,
  accountId: string,
  conid: string,
  at: IsoDateTime,
  inclusive: boolean,
): Decimal {
  const before = (t: IsoDateTime) => (inclusive ? t <= at : t < at);
  let cost = ZERO;
  for (const h of lots.get(`${accountId}|${conid}`) ?? []) {
    if (!before(h.openDateTime)) continue;
    cost = cost.plus(h.cost);
    for (const c of h.closings) if (before(c.dateTime)) cost = cost.minus(c.cost);
  }
  return cost;
}

/** Stand einer Kampagne nach einem Geschäft (für die Detailansicht). */
export interface CampaignStep {
  /** Bestand je Art nach dem Geschäft: Aktien, Calls, Puts (Kontrakte). */
  stock: Decimal;
  calls: Decimal;
  puts: Decimal;
  cashflow: { total: Decimal; options: Decimal; stocks: Decimal };
  /** Einstand der offenen Aktien-Lots. */
  stockCost: Decimal;
  avgCost: Decimal | null;
  /** (Einstand − Netto-Prämien bis hierher) / Aktienanzahl. */
  effectiveCost: Decimal | null;
}

/**
 * Laufende Summen einer Kampagne: Stand nach jedem Geschäft, je
 * Ereignisschlüssel (`executionKeys`). Bestände aus einem manuellen Beginn
 * zählen von Anfang an mit.
 */
export function campaignSteps(params: {
  campaign: Campaign;
  executions: readonly Execution[];
  transfers?: readonly PositionTransfer[];
  splits?: readonly SplitInput[];
  fifo: FifoResult;
}): Map<string, CampaignStep> {
  const { campaign } = params;
  const keys = new Set(campaign.executionKeys);
  const events = new Map<
    string,
    { instrument: InstrumentRef; quantity: Decimal; netCash: Decimal; dateTime: IsoDateTime }
  >();
  for (const e of params.executions) {
    if (keys.has(e.key) && e.accountId === campaign.accountId) events.set(e.key, e);
  }
  for (const t of params.transfers ?? []) {
    if (keys.has(t.key) && t.accountId === campaign.accountId)
      events.set(t.key, { ...t, netCash: ZERO });
  }
  for (const sp of params.splits ?? []) {
    if (keys.has(sp.key) && sp.accountId === campaign.accountId)
      events.set(sp.key, { ...sp, netCash: ZERO });
  }
  const lots = lotHistories(params.fifo);
  const stockConids = new Set<string>();
  for (const l of campaign.carriedIn)
    if (!isOption(l.instrument)) stockConids.add(l.instrument.conid);
  for (const ev of events.values())
    if (!isOption(ev.instrument)) stockConids.add(ev.instrument.conid);

  let stock = ZERO;
  let calls = ZERO;
  let puts = ZERO;
  let options = ZERO;
  let stocks = ZERO;
  const add = (i: InstrumentRef, q: Decimal) => {
    if (!isOption(i)) stock = stock.plus(q);
    else if (i.putCall === "C") calls = calls.plus(q);
    else puts = puts.plus(q);
  };
  for (const l of campaign.carriedIn) {
    add(l.instrument, l.quantity);
    if (isOption(l.instrument)) options = options.minus(l.cost);
    else stocks = stocks.minus(l.cost);
  }
  const out = new Map<string, CampaignStep>();
  // Geschäfte mit gleichem Zeitpunkt (Zuteilung: Option schließt, Aktie
  // öffnet bzw. schließt) zeigen alle den Stand nach dem letzten von ihnen.
  let batch: string[] = [];
  let batchTime: IsoDateTime | null = null;
  const flush = () => {
    const last = out.get(batch.at(-1) ?? "");
    if (last) for (const k of batch) out.set(k, last);
    batch = [];
  };
  for (const key of campaign.executionKeys) {
    const ev = events.get(key);
    if (!ev) continue;
    if (ev.dateTime !== batchTime) {
      flush();
      batchTime = ev.dateTime;
    }
    batch.push(key);
    add(ev.instrument, ev.quantity);
    if (isOption(ev.instrument)) options = options.plus(ev.netCash);
    else stocks = stocks.plus(ev.netCash);
    let stockCost = ZERO;
    for (const conid of stockConids) {
      stockCost = stockCost.plus(costAt(lots, campaign.accountId, conid, ev.dateTime, true));
    }
    const shares = stock;
    out.set(key, {
      stock,
      calls,
      puts,
      cashflow: { total: options.plus(stocks), options, stocks },
      stockCost,
      avgCost: shares.isZero() ? null : stockCost.div(shares),
      effectiveCost: shares.isZero() ? null : stockCost.minus(options).div(shares),
    });
  }
  flush();
  return out;
}
