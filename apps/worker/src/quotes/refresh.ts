import { INDEX_PROXY_SYMBOLS } from "@vtj/core";
import { type Database, schema } from "@vtj/db";
import { inArray } from "drizzle-orm";
import { errorMessage } from "../ops/events.ts";
import { fetchQuote } from "./twelve-data.ts";

/** US-Handelszeit mit etwas Nachlauf, damit der Schlusskurs sicher dabei ist (New York). */
export const QUOTES_WINDOW = { from: "09:35", to: "16:45" } as const;
export const QUOTES_INTERVAL_MS = 30 * 60_000;

/**
 * Sind die Fondskurse fällig? Werktags in der US-Handelszeit alle 30 Minuten,
 * dazu sofort, wenn noch keiner da ist. Das sind höchstens 30 Abrufe am Tag;
 * der Gratis-Tarif erlaubt 800.
 */
export function isQuoteRefreshDue(lastFetchedAt: Date | null, now = new Date()): boolean {
  if (!lastFetchedAt) return true;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  if (part("weekday") === "Sat" || part("weekday") === "Sun") return false;
  const time = `${part("hour")}:${part("minute")}`;
  if (time < QUOTES_WINDOW.from || time > QUOTES_WINDOW.to) return false;
  return now.getTime() - lastFetchedAt.getTime() >= QUOTES_INTERVAL_MS - 60_000;
}

/**
 * Aktualisiert fällige Fondskurse für die Näherung der Indexstände und liefert
 * die Anzahl. Ohne Schlüssel passiert nichts. Fehler werden nur protokolliert:
 * Der Import darf nie an dieser Nebenquelle scheitern, der alte Kurs bleibt.
 */
export async function refreshQuotes(
  db: Database,
  apiKey: string | undefined,
  now = new Date(),
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  if (!apiKey) return 0;
  let updated = 0;
  try {
    const rows = await db
      .select({ symbol: schema.marketQuote.symbol, fetchedAt: schema.marketQuote.fetchedAt })
      .from(schema.marketQuote)
      .where(inArray(schema.marketQuote.symbol, [...INDEX_PROXY_SYMBOLS]));
    const last = new Map(rows.map((r) => [r.symbol, r.fetchedAt]));
    for (const symbol of INDEX_PROXY_SYMBOLS) {
      if (!isQuoteRefreshDue(last.get(symbol) ?? null, now)) continue;
      const q = await fetchQuote(symbol, apiKey, fetchFn);
      const values = {
        price: q.price.toString(),
        currency: q.currency,
        quotedAt: q.quotedAt,
        fetchedAt: now,
      };
      await db
        .insert(schema.marketQuote)
        .values({ symbol, ...values })
        .onConflictDoUpdate({ target: schema.marketQuote.symbol, set: values });
      updated++;
    }
  } catch (err) {
    console.warn(`Fondskurse nicht aktualisiert: ${errorMessage(err)}`);
  }
  return updated;
}
