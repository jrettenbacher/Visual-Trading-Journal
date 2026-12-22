import { Decimal } from "@vtj/core";

const QUOTE_URL = "https://api.twelvedata.com/quote";
const TIMEOUT_MS = 15_000;

export interface Quote {
  symbol: string;
  price: Decimal;
  currency: string;
  quotedAt: Date;
}

/** Liest eine Antwort von /quote; wirft bei Fehlermeldung oder unerwartetem Inhalt. */
export function parseQuote(symbol: string, body: unknown): Quote {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.status === "error") throw new Error(`Twelve Data meldet Fehler ${String(b.code)}`);
  const at = typeof b.last_quote_at === "number" ? b.last_quote_at : b.timestamp;
  if (
    b.symbol !== symbol ||
    typeof b.close !== "string" ||
    !/^\d+(\.\d+)?$/.test(b.close) ||
    typeof b.currency !== "string" ||
    typeof at !== "number"
  ) {
    throw new Error(`Unerwartete Antwort von Twelve Data für ${symbol}`);
  }
  const price = new Decimal(b.close);
  if (price.isZero()) throw new Error(`Twelve Data meldet für ${symbol} den Kurs 0`);
  return { symbol, price, currency: b.currency, quotedAt: new Date(at * 1000) };
}

/** Holt den letzten Kurs eines US-Fonds. Der Schlüssel steht im Header, nie in der Adresse. */
export async function fetchQuote(
  symbol: string,
  apiKey: string,
  fetchFn: typeof fetch = fetch,
): Promise<Quote> {
  const url = `${QUOTE_URL}?${new URLSearchParams({ symbol, country: "United States" })}`;
  const res = await fetchFn(url, {
    headers: { Authorization: `apikey ${apiKey}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Twelve Data antwortet mit HTTP ${res.status}`);
  return parseQuote(symbol, await res.json());
}
