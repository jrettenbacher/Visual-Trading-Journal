import { Decimal, estimateIndexLevel, indexProxy } from "@vtj/core";
import { schema } from "@vtj/db";
import { cache } from "react";
import { db } from "./db";
import { fmtDate, fmtMoney, fmtNumber } from "./format";

export interface FundQuote {
  price: Decimal;
  currency: string;
  quotedAt: Date;
}

export interface IndexLevel {
  value: Decimal;
  currency: string;
  /** Erklärung der Näherung für den Tooltip. */
  hint: string;
}

/** Letzte Fondskurse (IWM, SPY) aus dem Worker; je Anfrage nur einmal geladen. */
export const loadFundQuotes = cache(async (): Promise<Map<string, FundQuote>> => {
  const rows = await db.select().from(schema.marketQuote);
  return new Map(
    rows.map((r) => [
      r.symbol,
      { price: new Decimal(r.price), currency: r.currency, quotedAt: r.quotedAt },
    ]),
  );
});

function fmtBerlin(at: Date): string {
  const [date = "", time = ""] = at
    .toLocaleString("sv-SE", { timeZone: "Europe/Berlin" })
    .split(" ");
  return `${fmtDate(date)}, ${time.slice(0, 5)} Uhr`;
}

/** Genäherter Indexstand eines Basiswerts; null ohne Näherung oder ohne Fondskurs. */
export function indexLevelOf(
  symbol: string,
  quotes: ReadonlyMap<string, FundQuote>,
): IndexLevel | null {
  const proxy = indexProxy(symbol);
  const quote = proxy ? quotes.get(proxy.etf) : undefined;
  const value = quote ? estimateIndexLevel(symbol, quote.price) : null;
  if (!proxy || !quote || !value) return null;
  return {
    value,
    currency: quote.currency,
    hint:
      `Näherung, kein amtlicher Indexstand: Fonds ${proxy.etf} ` +
      `${fmtMoney(quote.price, quote.currency)} × ${fmtNumber(proxy.factor)}, ` +
      `meist unter 0,5 % Abweichung. Kurs vom ${fmtBerlin(quote.quotedAt)}`,
  };
}
