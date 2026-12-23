import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  numeric,
  pgTable,
  primaryKey,
  smallint,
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

/**
 * Grid-Pläne (`gridPlan()` in `@vtj/core`) je Strategie, Depot und Basiswert.
 * Ein Plan gilt ab `started_on` bis zum Beginn des nächsten; frühere bleiben
 * als Historie, damit Trades gegen den damals gültigen Plan geprüft werden.
 * Hängt bewusst nicht an der Zuordnung, damit deren Aufheben nichts löscht.
 */
export const strategyGrid = pgTable(
  "strategy_grid",
  {
    strategyId: uuid("strategy_id")
      .notNull()
      .references(() => strategy.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => brokerAccount.id, { onDelete: "cascade" }),
    underlyingKey: text("underlying_key").notNull(),
    startedOn: date("started_on").notNull(),
    /** Kurs von Level 0. */
    initial: numeric("initial").notNull(),
    /** Abstand zum vorherigen Level als Anteil, 0.05 = 5 %. */
    step: numeric("step").notNull(),
    /** Anzahl Level unterhalb des Startpreises. */
    levels: smallint("levels").notNull(),
    contractsPerLevel: smallint("contracts_per_level").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.strategyId, t.accountId, t.underlyingKey, t.startedOn] }),
    index("strategy_grid_account_idx").on(t.accountId),
    check(
      "strategy_grid_range",
      sql`${t.initial} > 0 and ${t.step} > 0 and ${t.step} < 1 and ${t.levels} between 1 and 50 and ${t.contractsPerLevel} between 1 and 100`,
    ),
    check("strategy_grid_note_len", sql`char_length(${t.note}) <= 500`),
  ],
);
