import { Decimal } from "./money.ts";

/**
 * Näherung für Indexstände, die IBKR im Flex-Bericht nicht liefert: Kurs eines
 * börsengehandelten Fonds auf den Index mal fester Faktor.
 *
 * Faktoren aus 53 Wochenschlusskursen bis 18.12.2026: RUT/IWM lag zwischen
 * 10,039 und 10,086, SPX/SPY zwischen 10,011 und 10,088, die Näherung also
 * höchstens 0,5 % daneben. Das Verhältnis wandert langsam (Kosten und
 * Ausschüttungen der Fonds): etwa einmal im Jahr prüfen und hier nachstellen.
 */
export interface IndexProxy {
  /** Börsenkürzel des Fonds. */
  etf: string;
  factor: Decimal;
}

export const INDEX_PROXIES: Readonly<Record<string, IndexProxy>> = {
  RUT: { etf: "IWM", factor: new Decimal("10.06") },
  SPX: { etf: "SPY", factor: new Decimal("10.04") },
};

/** Fonds, deren Kurse für die Näherung gebraucht werden. */
export const INDEX_PROXY_SYMBOLS: readonly string[] = Object.values(INDEX_PROXIES).map(
  (p) => p.etf,
);

export function indexProxy(symbol: string): IndexProxy | null {
  return Object.hasOwn(INDEX_PROXIES, symbol) ? (INDEX_PROXIES[symbol] ?? null) : null;
}

/** Genäherter Indexstand aus dem Fondskurs; null, wenn es für das Symbol keine Näherung gibt. */
export function estimateIndexLevel(symbol: string, etfPrice: Decimal): Decimal | null {
  const proxy = indexProxy(symbol);
  return proxy ? etfPrice.times(proxy.factor) : null;
}
