import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth.ts";
import { brokerAccount } from "./domain.ts";

/**
 * Strategien: Nutzereingaben wie das Journal. Eine Strategie gehört dem Nutzer
 * und ist in jedem Depot anwendbar; ihre Dokumentation steht nur hier in der
 * Datenbank, nie im Repository.
 */
export const strategy = pgTable(
  "strategy",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    summary: text("summary"),
    /** Dokumentation in Markdown. */
    documentation: text("documentation"),
    /** Link auf die ausführliche Quelle, z. B. ein Dokument. */
    docUrl: text("doc_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex("strategy_user_name_idx").on(t.userId, sql`lower(${t.name})`),
    check("strategy_name_len", sql`char_length(${t.name}) between 1 and 60`),
    check("strategy_summary_len", sql`char_length(${t.summary}) <= 500`),
    check("strategy_documentation_len", sql`char_length(${t.documentation}) <= 100000`),
    check("strategy_doc_url_len", sql`char_length(${t.docUrl}) <= 500`),
  ],
);

/**
 * Zuordnung einer Strategie je Depot und Basiswert (`underlyingKey()` in
 * `@vtj/core`). Höchstens eine Strategie je Paar, damit kein Trade doppelt
 * zählt. `since`: nur Kampagnen, die ab diesem Tag begannen, gehören dazu.
 */
export const strategyAssignment = pgTable(
  "strategy_assignment",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => brokerAccount.id, { onDelete: "cascade" }),
    underlyingKey: text("underlying_key").notNull(),
    strategyId: uuid("strategy_id")
      .notNull()
      .references(() => strategy.id, { onDelete: "cascade" }),
    /** Symbol zum Zeitpunkt der Eingabe, nur zur Anzeige. */
    symbol: text("symbol").notNull(),
    since: date("since"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.accountId, t.underlyingKey] }),
    index("strategy_assignment_strategy_idx").on(t.strategyId),
  ],
);
