import { Decimal } from "decimal.js";

/**
 * Geldbeträge sind nie JavaScript-`number`, sondern immer Decimal mit Währung.
 * Gerundet wird nur in der Anzeige.
 */
Decimal.set({ precision: 34, rounding: Decimal.ROUND_HALF_EVEN });

export { Decimal };

/** Anzeigewährungen, zwischen denen ein Depot umgeschaltet werden kann. */
export const DISPLAY_CURRENCIES = ["EUR", "USD"] as const;
export type DisplayCurrency = (typeof DISPLAY_CURRENCIES)[number];

export function isDisplayCurrency(value: string): value is DisplayCurrency {
  return (DISPLAY_CURRENCIES as readonly string[]).includes(value);
}

/** ISO-4217-Code, z. B. "USD", "EUR", "CHF". */
export type CurrencyCode = string;

export interface Money {
  readonly amount: Decimal;
  readonly currency: CurrencyCode;
}

const CURRENCY_RE = /^[A-Z]{3}$/;

export function money(amount: string | Decimal, currency: CurrencyCode): Money {
  if (!CURRENCY_RE.test(currency)) {
    throw new Error(`Ungültige Währung: ${currency}`);
  }
  if (typeof (amount as unknown) === "number") {
    throw new Error("Geldbeträge nie als number übergeben, sondern als String oder Decimal");
  }
  return { amount: new Decimal(amount), currency };
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new Error(`Währungen passen nicht zusammen: ${a.currency} und ${b.currency}`);
  }
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { amount: a.amount.plus(b.amount), currency: a.currency };
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return { amount: a.amount.minus(b.amount), currency: a.currency };
}

export function sum(values: readonly Money[], currency: CurrencyCode): Money {
  return values.reduce((acc, v) => add(acc, v), money("0", currency));
}

/**
 * Rechnet einen Betrag mit einem Kurs um. `rate` ist der Preis einer Einheit
 * der Ausgangswährung in der Zielwährung (wie fxRateToBase bei IBKR).
 */
export function convert(value: Money, to: CurrencyCode, rate: string | Decimal): Money {
  if (value.currency === to) return value;
  const r = new Decimal(rate);
  if (r.lte(0)) throw new Error(`Ungültiger Kurs ${r.toString()} für ${value.currency}/${to}`);
  return { amount: value.amount.times(r), currency: to };
}

/** Formatierung im deutschen Zahlenformat; nur für die Anzeige. */
export function formatMoney(value: Money, fractionDigits = 2): string {
  const rounded = value.amount.toDecimalPlaces(fractionDigits, Decimal.ROUND_HALF_UP);
  const [intPart = "0", fracPart = ""] = rounded.abs().toFixed(fractionDigits).split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const sign = rounded.isNegative() && !rounded.isZero() ? "-" : "";
  const body = fractionDigits > 0 ? `${grouped},${fracPart}` : grouped;
  const symbol = value.currency === "EUR" ? "€" : value.currency === "USD" ? "$" : value.currency;
  return `${sign}${body} ${symbol}`;
}
