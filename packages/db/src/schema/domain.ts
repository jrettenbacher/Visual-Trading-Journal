import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  date,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth.ts";

/**
 * Stammdaten für Depots.
 *
 * Eine Flex-Verbindung (Token plus Query-ID) gehört zu einem IBKR-Login und
 * liefert ein Depot (Einzelkonto) oder mehrere (Master-Konto mit Unterkonten).
 * Die Limits von IBKR (10 Anfragen pro Minute) gelten je Token, deshalb plant
 * der Worker je Verbindung, nicht je Depot.
 */

export const flexConnectionKind = pgEnum("flex_connection_kind", ["single", "master"]);
export const brokerAccountKind = pgEnum("broker_account_kind", ["single", "master", "sub"]);
export const displayCurrency = pgEnum("display_currency", ["EUR", "USD"]);
/** Lot-Auswahl beim Schließen: FIFO (steuerlich, wie IBKR) oder LOFO (Lowest-In, First-Out). */
export const lotMethod = pgEnum("lot_method", ["fifo", "lofo"]);
export const flexConnectionStatus = pgEnum("flex_connection_status", ["new", "ok", "error"]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const flexConnection = pgTable(
  "flex_connection",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    kind: flexConnectionKind("kind").notNull(),
    /** AES-256-GCM-verschlüsselter Token (Base64: IV | Ciphertext | Tag). Nie im Klartext. */
    tokenCiphertext: text("token_ciphertext"),
    /** Query-IDs je Zweck: { "activity": "123456", "tradeConfirm": "654321" } (Handelsbestätigungen optional). */
    queryIds: jsonb("query_ids").$type<Record<string, string>>().notNull().default({}),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    /** Bei Master-Verbindungen die Konto-ID des Masters (z. B. F1234567); Pflicht für kind = master. */
    masterAccountId: text("master_account_id"),
    /** Optionaler Beginn der Historie; sonst das früheste Eröffnungsdatum der Depots. */
    historyStart: date("history_start"),
    status: flexConnectionStatus("status").notNull().default("new"),
    lastErrorCode: text("last_error_code"),
    lastError: text("last_error"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    /** Beginn des letzten Abrufversuchs; steuert, ob der tägliche Import heute schon lief. */
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    /** Gesetzt, sobald die Historie seit Kontoeröffnung vollständig geladen ist. */
    backfillCompletedAt: timestamp("backfill_completed_at", { withTimezone: true }),
    /** Letzter Abruf der Handelsbestätigungen (queryIds.tradeConfirm), ob erfolgreich steht in last_confirm_error. */
    lastConfirmAt: timestamp("last_confirm_at", { withTimezone: true }),
    /** Fehler beim letzten Abruf der Handelsbestätigungen; null, wenn er klappte. */
    lastConfirmError: text("last_confirm_error"),
    ...timestamps,
  },
  (t) => [
    index("flex_connection_user_idx").on(t.userId),
    check(
      "flex_connection_master_has_account",
      sql`(${t.kind} = 'master') = (${t.masterAccountId} IS NOT NULL)`,
    ),
  ],
);

export const brokerAccount = pgTable(
  "broker_account",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    flexConnectionId: uuid("flex_connection_id").references(() => flexConnection.id, {
      onDelete: "set null",
    }),
    /** IBKR-Konto-ID, z. B. U1234567. */
    ibkrAccountId: text("ibkr_account_id").notNull(),
    name: text("name").notNull(),
    kind: brokerAccountKind("kind").notNull(),
    /** Übergeordnetes Master-Konto bei Unterkonten. */
    parentId: uuid("parent_id").references((): AnyPgColumn => brokerAccount.id, {
      onDelete: "set null",
    }),
    /** Basiswährung bei IBKR (ISO 4217). */
    baseCurrency: text("base_currency").notNull(),
    /** Anzeigewährung in der App, je Depot zwischen EUR und USD umschaltbar. */
    displayCurrency: displayCurrency("display_currency").notNull().default("EUR"),
    /** Lot-Methode für Realisiert, Einstand und Kampagnen; der Abgleich mit IBKR bleibt FIFO. */
    lotMethod: lotMethod("lot_method").notNull().default("fifo"),
    /** Eröffnungsdatum, Startpunkt für den Backfill der Historie. */
    openedOn: date("opened_on"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("broker_account_ibkr_account_id_uq").on(t.ibkrAccountId),
    index("broker_account_user_idx").on(t.userId),
    index("broker_account_parent_idx").on(t.parentId),
    check("broker_account_base_currency_iso", sql`${t.baseCurrency} ~ '^[A-Z]{3}$'`),
    check("broker_account_sub_has_parent", sql`(${t.kind} = 'sub') = (${t.parentId} IS NOT NULL)`),
  ],
);

/** Frei wählbare Gruppen für Ansichten, z. B. "GmbH gesamt" oder "Alle Depots". */
export const accountGroup = pgTable(
  "account_group",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    displayCurrency: displayCurrency("display_currency").notNull().default("EUR"),
    ...timestamps,
  },
  (t) => [uniqueIndex("account_group_user_name_uq").on(t.userId, t.name)],
);

export const accountGroupMember = pgTable(
  "account_group_member",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => accountGroup.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => brokerAccount.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.accountId] })],
);

/** Protokoll für Login, Token-Änderungen und Importe. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>(),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_created_idx").on(t.createdAt)],
);
