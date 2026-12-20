import { Decimal } from "decimal.js";
import type { FxRateInput, IsoDate } from "./model.ts";
import { type CurrencyCode, type Money, money } from "./money.ts";

/**
 * Tageskurse für die Umrechnung. Vergangene Werte werden mit dem Kurs ihres
 * Tages umgerechnet; fehlt für einen Tag ein Kurs (Wochenende, Feiertag),
 * gilt der letzte Kurs davor. Umkehrkurse und Kreuzkurse über eine
 * gemeinsame Währung (meist die Basiswährung) werden abgeleitet.
 */
export class FxTable {
  /** "FROM>TO" → nach Datum sortierte Kurse. */
  private readonly series = new Map<string, { date: IsoDate; rate: Decimal; inverse: boolean }[]>();
  private readonly currencies = new Set<CurrencyCode>();

  constructor(rates: readonly FxRateInput[]) {
    // Umkehrkurse werden als Kehrwert-Kennzeichen gespeichert und beim
    // Umrechnen geteilt statt mit 1/Kurs multipliziert (kein Rundungsrest).
    const byPair = new Map<string, Map<IsoDate, { rate: Decimal; inverse: boolean }>>();
    const put = (from: string, to: string, date: IsoDate, rate: Decimal, inverse: boolean) => {
      const k = `${from}>${to}`;
      const m = byPair.get(k) ?? new Map<IsoDate, { rate: Decimal; inverse: boolean }>();
      if (!m.has(date)) m.set(date, { rate, inverse });
      byPair.set(k, m);
    };
    for (const r of rates) {
      if (r.from === r.to || r.rate.lte(0)) continue;
      put(r.from, r.to, r.date, r.rate, false);
      this.currencies.add(r.from);
      this.currencies.add(r.to);
    }
    // Umkehrkurse nur, wo es keinen direkten Kurs am selben Tag gibt.
    for (const r of rates) {
      if (r.from === r.to || r.rate.lte(0)) continue;
      put(r.to, r.from, r.date, r.rate, true);
    }
    for (const [k, m] of byPair) {
      this.series.set(
        k,
        [...m.entries()]
          .map(([date, v]) => ({ date, ...v }))
          .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
      );
    }
  }

  private direct(
    from: CurrencyCode,
    to: CurrencyCode,
    date: IsoDate,
  ): { rate: Decimal; inverse: boolean } | null {
    const s = this.series.get(`${from}>${to}`);
    if (!s || s.length === 0) return null;
    let lo = 0;
    let hi = s.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const entry = s[mid];
      if (entry && entry.date <= date) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    // Vor dem ersten bekannten Kurs: den ersten nehmen statt zu scheitern.
    return s[found] ?? s[0] ?? null;
  }

  /** Rechnet einen Betrag um (multipliziert bzw. teilt je nach Richtung des Kurses). */
  apply(amount: Decimal, from: CurrencyCode, to: CurrencyCode, date: IsoDate): Decimal {
    if (from === to) return amount;
    const step = (v: Decimal, r: { rate: Decimal; inverse: boolean }) =>
      r.inverse ? v.div(r.rate) : v.times(r.rate);
    const d = this.direct(from, to, date);
    if (d) return step(amount, d);
    for (const via of this.currencies) {
      if (via === from || via === to) continue;
      const a = this.direct(from, via, date);
      const b = a ? this.direct(via, to, date) : null;
      if (a && b) return step(step(amount, a), b);
    }
    throw new Error(`Kein Wechselkurs ${from}/${to} für ${date}`);
  }

  /** Kurs: eine Einheit `from` kostet so viel `to` am Tag `date`. */
  rate(from: CurrencyCode, to: CurrencyCode, date: IsoDate): Decimal {
    return this.apply(new Decimal(1), from, to, date);
  }

  has(from: CurrencyCode, to: CurrencyCode, date: IsoDate): boolean {
    try {
      this.rate(from, to, date);
      return true;
    } catch {
      return false;
    }
  }

  convert(value: Money, to: CurrencyCode, date: IsoDate): Money {
    if (value.currency === to) return value;
    return money(this.apply(value.amount, value.currency, to, date), to);
  }
}

/**
 * Rechnet einen Betrag in die Anzeigewährung um. Ist die Zielwährung die
 * Basiswährung und liegt der Kurs des Geschäfts vor (fxRateToBase), wird
 * dieser genommen, sonst der Tageskurs aus der Tabelle.
 */
export function toCurrency(
  fx: FxTable,
  value: Money,
  to: CurrencyCode,
  date: IsoDate,
  hint?: { base: CurrencyCode; fxRateToBase: Decimal | null },
): Money {
  if (value.currency === to) return value;
  if (hint?.fxRateToBase && hint.base === to && hint.fxRateToBase.gt(0)) {
    return money(value.amount.times(hint.fxRateToBase), to);
  }
  return fx.convert(value, to, date);
}
