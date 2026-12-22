import { Decimal } from "decimal.js";
import type { Lot } from "./fifo.ts";
import { type FxTable, toCurrency } from "./fx.ts";
import {
  type InstrumentRef,
  type IsoDate,
  isOption,
  underlyingKey,
  underlyingSymbol,
} from "./model.ts";
import { type CurrencyCode, type Money, money } from "./money.ts";

/**
 * Kapitalbindung und Depotübersicht.
 *
 * - Investiert: Long-Positionen (Aktien, Fonds, gekaufte Optionen) zum Einstand.
 * - Gebunden: Short-Optionen, die bei Ausübung Kapital binden:
 *   Strike × Multiplikator × Kontrakte, auch bei Index-Optionen. Short Calls,
 *   die durch Aktien im selben Konto gedeckt sind, binden nichts (ebenso
 *   Short Puts, die durch Leerverkäufe gedeckt sind). Durch gekaufte Optionen
 *   abgesicherte Shorts (Spread) binden nur die Spreadbreite; bei Short Calls
 *   und Short Puts zugleich (Strangle) zählt nur die größere Seite.
 *   Leerverkaufte Aktien binden ihren Einstand.
 * - Freies Kapital = Cash − gebunden, gehebelt = Betrag, um den es negativ ist.
 * - Cashquote = frei / (Cash + investiert), Hebel = (gebunden + investiert) / (Cash + investiert).
 */

export type AssetType = "asset-long" | "asset-short" | "+C" | "-C" | "+P" | "-P";
export const ASSET_TYPES: readonly AssetType[] = [
  "asset-long",
  "asset-short",
  "+C",
  "-C",
  "+P",
  "-P",
];

export interface Holding {
  accountId: string;
  instrument: InstrumentRef;
  /** Vorzeichenbehaftete Menge. */
  quantity: Decimal;
  /** Einstand in Handelswährung (Long positiv, Short negativ). */
  cost: Decimal;
}

/** Fasst offene Lots je Konto und conid zu Beständen zusammen. */
export function holdingsFromLots(lots: readonly Lot[]): Holding[] {
  const map = new Map<string, Holding>();
  for (const lot of lots) {
    const k = `${lot.accountId}|${lot.instrument.conid}`;
    const h = map.get(k);
    if (h) {
      h.quantity = h.quantity.plus(lot.quantity);
      h.cost = h.cost.plus(lot.cost);
    } else {
      map.set(k, {
        accountId: lot.accountId,
        instrument: lot.instrument,
        quantity: lot.quantity,
        cost: lot.cost,
      });
    }
  }
  return [...map.values()].filter((h) => !h.quantity.isZero());
}

export interface UnderlyingCapital {
  accountId: string;
  underlyingKey: string;
  symbol: string;
  currency: CurrencyCode;
  invested: Decimal;
  bound: Decimal;
  byType: Record<AssetType, Decimal>;
  /** Je conid gebundenes Kapital einer Short-Option (nach Deckung). */
  boundByConid: Map<string, Decimal>;
}

const ZERO = new Decimal(0);

function emptyByType(): Record<AssetType, Decimal> {
  return {
    "asset-long": ZERO,
    "asset-short": ZERO,
    "+C": ZERO,
    "-C": ZERO,
    "+P": ZERO,
    "-P": ZERO,
  };
}

/** Kapitalbindung je Konto und Basiswert, in Handelswährung. */
export function capitalByUnderlying(holdings: readonly Holding[]): UnderlyingCapital[] {
  const groups = new Map<string, Holding[]>();
  for (const h of holdings) {
    const k = `${h.accountId}|${underlyingKey(h.instrument)}`;
    const g = groups.get(k) ?? [];
    g.push(h);
    groups.set(k, g);
  }

  const out: UnderlyingCapital[] = [];
  for (const g of groups.values()) {
    const first = g[0];
    if (!first) continue;
    const byType = emptyByType();
    const boundByConid = new Map<string, Decimal>();
    const add = (t: AssetType, v: Decimal) => {
      byType[t] = byType[t].plus(v);
    };

    const stocks = g.filter((h) => !isOption(h.instrument));
    const options = g.filter((h) => isOption(h.instrument));
    let longShares = ZERO;
    let shortShares = ZERO;
    for (const s of stocks) {
      if (s.quantity.gt(0)) {
        longShares = longShares.plus(s.quantity);
        add("asset-long", s.cost);
      } else {
        shortShares = shortShares.plus(s.quantity.abs());
        add("asset-short", s.cost.abs());
      }
    }
    for (const o of options.filter((h) => h.quantity.gt(0))) {
      add(o.instrument.putCall === "C" ? "+C" : "+P", o.cost);
    }

    // Deckung: Short Calls durch Long-Aktien, Short Puts durch Short-Aktien,
    // jeweils niedrigster Strike zuerst. Was danach offen ist, sichern gekaufte
    // Optionen derselben Art mit gleichem oder späterem Verfall ab (Spread):
    // gebunden ist dann nur die Spreadbreite.
    const longPool = (putCall: "C" | "P") =>
      options
        .filter((h) => h.quantity.gt(0) && h.instrument.putCall === putCall)
        .map((h) => ({ instrument: h.instrument, free: h.quantity }))
        // Beste Absicherung zuerst: Puts mit hohem, Calls mit niedrigem Strike.
        .sort((a, b) => {
          const c = (a.instrument.strike ?? ZERO).cmp(b.instrument.strike ?? ZERO);
          return putCall === "P" ? -c : c;
        });
    const sideBound = { C: ZERO, P: ZERO };
    const cover = (putCall: "C" | "P", shares: Decimal) => {
      let free = shares;
      const longs = longPool(putCall);
      const shorts = options
        .filter((h) => h.quantity.lt(0) && h.instrument.putCall === putCall)
        .sort((a, b) => (a.instrument.strike ?? ZERO).cmp(b.instrument.strike ?? ZERO));
      for (const o of shorts) {
        const mult = o.instrument.multiplier;
        const strike = o.instrument.strike ?? ZERO;
        const contracts = o.quantity.abs();
        const coverable = mult.gt(0) ? Decimal.min(contracts, free.div(mult).floor()) : ZERO;
        free = free.minus(coverable.times(mult));
        let uncovered = contracts.minus(coverable);
        let bound = ZERO;
        for (const l of longs) {
          if (uncovered.isZero()) break;
          if (l.free.isZero()) continue;
          const expiry = o.instrument.expiry;
          const longExpiry = l.instrument.expiry;
          if (expiry && longExpiry && longExpiry < expiry) continue;
          const n = Decimal.min(uncovered, l.free);
          const longStrike = l.instrument.strike ?? ZERO;
          const width = putCall === "P" ? strike.minus(longStrike) : longStrike.minus(strike);
          bound = bound.plus(Decimal.max(width, ZERO).times(mult).times(n));
          l.free = l.free.minus(n);
          uncovered = uncovered.minus(n);
        }
        bound = bound.plus(strike.times(mult).times(uncovered));
        boundByConid.set(o.instrument.conid, bound);
        sideBound[putCall] = sideBound[putCall].plus(bound);
      }
    };
    cover("C", longShares);
    cover("P", shortShares);
    // Short Calls und Short Puts auf denselben Basiswert (Strangle) können
    // nicht beide ins Geld laufen: gebunden ist nur die größere Seite.
    if (sideBound.C.gt(0) && sideBound.P.gt(0)) {
      const drop: "C" | "P" = sideBound.C.gte(sideBound.P) ? "P" : "C";
      sideBound[drop] = ZERO;
      for (const o of options) {
        if (o.quantity.lt(0) && o.instrument.putCall === drop) {
          boundByConid.set(o.instrument.conid, ZERO);
        }
      }
    }
    add("-C", sideBound.C);
    add("-P", sideBound.P);

    out.push({
      accountId: first.accountId,
      underlyingKey: underlyingKey(first.instrument),
      symbol: underlyingSymbol(first.instrument),
      currency: first.instrument.currency,
      invested: byType["asset-long"].plus(byType["+C"]).plus(byType["+P"]),
      bound: byType["asset-short"].plus(byType["-C"]).plus(byType["-P"]),
      byType,
      boundByConid,
    });
  }
  return out;
}

export interface CapitalOverview {
  currency: CurrencyCode;
  date: IsoDate;
  invested: Money;
  bound: Money;
  cash: Money;
  free: Money;
  leveraged: Money;
  cashAndInvestments: Money;
  /** frei / (Cash + investiert); null, wenn der Nenner 0 ist. */
  cashRatio: Decimal | null;
  /** (gebunden + investiert) / (Cash + investiert). */
  leverage: Decimal | null;
  /** Kapitalbindung je Basiswert (über Konten zusammengefasst), absteigend. */
  byUnderlying: { underlyingKey: string; symbol: string; amount: Money }[];
  byType: Record<AssetType, Money>;
}

/**
 * Depotübersicht in der Anzeigewährung. Aktuelle Werte werden mit dem Kurs
 * des Stichtags (letzter Import) umgerechnet.
 */
export function capitalOverview(params: {
  holdings: readonly Holding[];
  /** Barguthaben, z. B. NAV-Cash je Konto in Basiswährung. */
  cash: readonly Money[];
  currency: CurrencyCode;
  fx: FxTable;
  date: IsoDate;
}): CapitalOverview {
  const { currency, fx, date } = params;
  const conv = (v: Decimal, from: CurrencyCode) =>
    toCurrency(fx, money(v, from), currency, date).amount;

  let invested = ZERO;
  let bound = ZERO;
  const byType = emptyByType();
  const byUnderlying = new Map<string, { symbol: string; amount: Decimal }>();
  for (const u of capitalByUnderlying(params.holdings)) {
    const inv = conv(u.invested, u.currency);
    const bnd = conv(u.bound, u.currency);
    invested = invested.plus(inv);
    bound = bound.plus(bnd);
    for (const t of ASSET_TYPES) byType[t] = byType[t].plus(conv(u.byType[t], u.currency));
    const entry = byUnderlying.get(u.underlyingKey) ?? { symbol: u.symbol, amount: ZERO };
    entry.amount = entry.amount.plus(inv).plus(bnd);
    byUnderlying.set(u.underlyingKey, entry);
  }
  const cash = params.cash.reduce((a, c) => a.plus(conv(c.amount, c.currency)), ZERO);
  const free = cash.minus(bound);
  const ci = cash.plus(invested);

  const m = (v: Decimal) => money(v, currency);
  return {
    currency,
    date,
    invested: m(invested),
    bound: m(bound),
    cash: m(cash),
    free: m(free),
    leveraged: m(free.isNegative() ? free.neg() : ZERO),
    cashAndInvestments: m(ci),
    cashRatio: ci.isZero() ? null : free.div(ci),
    leverage: ci.isZero() ? null : bound.plus(invested).div(ci),
    byUnderlying: [...byUnderlying.entries()]
      .map(([k, v]) => ({ underlyingKey: k, symbol: v.symbol, amount: m(v.amount) }))
      .sort((a, b) => b.amount.amount.cmp(a.amount.amount)),
    byType: Object.fromEntries(ASSET_TYPES.map((t) => [t, m(byType[t])])) as Record<
      AssetType,
      Money
    >,
  };
}
