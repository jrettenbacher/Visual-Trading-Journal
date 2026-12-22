import { numeric, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Letzter Kurs je Fonds (IWM, SPY) von Twelve Data, aus dem die Oberfläche
 * Indexstände nähert. Keine IBKR-Daten: fließt nie in den Rechenkern ein und
 * darf jederzeit gelöscht werden.
 */
export const marketQuote = pgTable("market_quote", {
  symbol: text("symbol").primaryKey(),
  price: numeric("price").notNull(),
  currency: text("currency").notNull(),
  /** Zeitpunkt des Kurses laut Anbieter. */
  quotedAt: timestamp("quoted_at", { withTimezone: true }).notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});
