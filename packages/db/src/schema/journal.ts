import { sql } from "drizzle-orm";
import { check, pgTable, primaryKey, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth.ts";
import { brokerAccount } from "./domain.ts";

/**
 * Journal: Nutzereingaben zu Positionen und Trades. Sie hängen an stabilen
 * IBKR-Schlüsseln, nie an abgeleiteten Zeilen, und überstehen deshalb jede
 * Neuberechnung und jeden erneuten Import.
 */

const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/**
 * Risikoklasse und Branche je Basiswert, depotübergreifend.
 * `underlying_key` ist die conid des Basiswerts (bei Optionen `underlyingConid`),
 * ersatzweise `sym:<Symbol>`, wie `underlyingKey()` in `@vtj/core`.
 */
export const positionNote = pgTable(
  "position_note",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    underlyingKey: text("underlying_key").notNull(),
    /** Symbol zum Zeitpunkt der Eingabe, nur zur Anzeige und für den Export. */
    symbol: text("symbol").notNull(),
    riskClass: text("risk_class"),
    sector: text("sector"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.underlyingKey] }),
    check("position_note_risk_class_len", sql`char_length(${t.riskClass}) <= 40`),
    check("position_note_sector_len", sql`char_length(${t.sector}) <= 80`),
  ],
);

/**
 * Stimmung (1–10, leer = k.A.) und Kommentar je Trade bzw. Bar-Buchung.
 * `kind = order`: `ref_key` ist der Order-Schlüssel aus der Trade-Liste
 * (`Konto|orderID|conid` bzw. ibkr_key der Einzelbuchung).
 * `kind = cash`: `ref_key` ist `Konto|ibkr_key` der Bar-Buchung.
 */
export const tradeNote = pgTable(
  "trade_note",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    refKey: text("ref_key").notNull(),
    mood: smallint("mood"),
    comment: text("comment"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.kind, t.refKey] }),
    check("trade_note_kind", sql`${t.kind} in ('order', 'cash')`),
    check("trade_note_mood_range", sql`${t.mood} between 1 and 10`),
    check("trade_note_comment_len", sql`char_length(${t.comment}) <= 2000`),
  ],
);

/**
 * Vom Nutzer gesetzter Kampagnenanfang ("Hier neue Position beginnen"): Mit
 * der Ausführung `ibkr_key` (tradeID der ersten Ausführung einer Order)
 * beginnt eine neue Kampagne. Der Rechenkern liest die Einträge als
 * `CoreInput.campaignStarts`.
 */
export const campaignStart = pgTable(
  "campaign_start",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => brokerAccount.id, { onDelete: "cascade" }),
    ibkrKey: text("ibkr_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.ibkrKey] })],
);
