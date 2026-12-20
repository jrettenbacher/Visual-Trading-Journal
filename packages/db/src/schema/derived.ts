import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { brokerAccount } from "./domain.ts";

/**
 * Abgeleitete Tabellen. Sie werden nur vom Rechenkern (`@vtj/core`) über die
 * Neuberechnung im Worker gefüllt und dürfen jederzeit gelöscht und neu
 * berechnet werden. Nutzereingaben hängen nie an diesen Zeilen, sondern an
 * IBKR-Schlüsseln (conid, tradeID).
 *
 * Beträge in Handelswährung (`currency`), `*_base` in Basiswährung des Depots.
 */

const amount = (name: string) => numeric(name);
const localDateTime = (name: string) => timestamp(name, { mode: "string" });

const accountRef = () =>
  uuid("account_id")
    .notNull()
    .references(() => brokerAccount.id, { onDelete: "cascade" });

/** Offene FIFO-Lots. */
export const lot = pgTable(
  "lot",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: accountRef(),
    conid: text("conid").notNull(),
    /** ibkr_key der Ausführung bzw. des Übertrags, der das Lot eröffnet hat. */
    openKey: text("open_key").notNull(),
    openDateTime: localDateTime("open_date_time").notNull(),
    side: text("side").notNull(),
    originalQuantity: numeric("original_quantity").notNull(),
    quantity: numeric("quantity").notNull(),
    cost: amount("cost").notNull(),
    costBase: amount("cost_base").notNull(),
    currency: text("currency").notNull(),
    fromTransfer: boolean("from_transfer").notNull().default(false),
  },
  (t) => [
    uniqueIndex("lot_account_open_key_uq").on(t.accountId, t.conid, t.openKey),
    index("lot_account_idx").on(t.accountId),
  ],
);

/** Geschlossene Lot-Anteile mit realisiertem Ergebnis (FIFO). */
export const lotClosing = pgTable(
  "lot_closing",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: accountRef(),
    conid: text("conid").notNull(),
    closeKey: text("close_key").notNull(),
    openKey: text("open_key").notNull(),
    openDateTime: localDateTime("open_date_time").notNull(),
    closeDateTime: localDateTime("close_date_time").notNull(),
    closeDate: date("close_date").notNull(),
    side: text("side").notNull(),
    /** verfallen, zugeteilt, ausgeübt oder geschlossen. */
    outcome: text("outcome").notNull(),
    quantity: numeric("quantity").notNull(),
    cost: amount("cost").notNull(),
    proceeds: amount("proceeds").notNull(),
    realized: amount("realized").notNull(),
    realizedBase: amount("realized_base").notNull(),
    currency: text("currency").notNull(),
  },
  (t) => [
    uniqueIndex("lot_closing_account_keys_uq").on(t.accountId, t.conid, t.closeKey, t.openKey),
    index("lot_closing_account_date_idx").on(t.accountId, t.closeDate),
  ],
);

export interface CampaignLegJson {
  conid: string;
  symbol: string;
  assetCategory: string;
  putCall: "P" | "C" | null;
  strike: string | null;
  expiry: string | null;
  multiplier: string;
  quantity: string;
  cost: string;
}

export interface OptionStatsJson {
  kind: "-P" | "-C" | "+P" | "+C";
  total: string;
  expired: string;
  assigned: string;
  closed: string;
}

/** Kampagnen je Depot und Basiswert. */
export const campaign = pgTable(
  "campaign",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: accountRef(),
    /** Stabil: `ibkrAccountId|underlyingKey|ersterZeitpunkt`. */
    campaignKey: text("campaign_key").notNull(),
    underlyingKey: text("underlying_key").notNull(),
    symbol: text("symbol").notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull(),
    firstDateTime: localDateTime("first_date_time").notNull(),
    lastDateTime: localDateTime("last_date_time").notNull(),
    holdingDays: integer("holding_days").notNull(),
    orderCount: integer("order_count").notNull(),
    cashflowTotal: amount("cashflow_total").notNull(),
    cashflowOptions: amount("cashflow_options").notNull(),
    cashflowStocks: amount("cashflow_stocks").notNull(),
    realized: amount("realized").notNull(),
    realizedBase: amount("realized_base").notNull(),
    stockQuantity: numeric("stock_quantity").notNull(),
    stockCost: amount("stock_cost").notNull(),
    avgCost: numeric("avg_cost"),
    effectiveCost: numeric("effective_cost"),
    nextExpiry: date("next_expiry"),
    bound: amount("bound").notNull(),
    investedLong: amount("invested_long").notNull(),
    investedShort: amount("invested_short").notNull(),
    marketValue: amount("market_value"),
    profit: amount("profit"),
    legs: jsonb("legs").$type<CampaignLegJson[]>().notNull(),
    optionStats: jsonb("option_stats").$type<OptionStatsJson[]>().notNull(),
    /** ibkr_keys der Ausführungen und Überträge der Kampagne. */
    executionKeys: jsonb("execution_keys").$type<string[]>().notNull(),
  },
  (t) => [
    uniqueIndex("campaign_account_key_uq").on(t.accountId, t.campaignKey),
    index("campaign_account_status_idx").on(t.accountId, t.status),
  ],
);

export interface PositionDiffJson {
  conid: string;
  symbol: string;
  computed: string;
  ibkr: string;
}

export interface RealizedDiffJson {
  key: string;
  symbol: string;
  computed: string;
  ibkr: string;
}

/** Ergebnis der letzten Neuberechnung je Depot: Abgleich mit IBKR und Hinweise. */
export const accountCheck = pgTable("account_check", {
  accountId: uuid("account_id")
    .primaryKey()
    .references(() => brokerAccount.id, { onDelete: "cascade" }),
  computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  /** Stichtag der verglichenen IBKR-Positionen. */
  positionsAsOf: date("positions_as_of"),
  ok: boolean("ok").notNull(),
  positionDiffs: jsonb("position_diffs").$type<PositionDiffJson[]>().notNull(),
  realizedDiffs: jsonb("realized_diffs").$type<RealizedDiffJson[]>().notNull(),
  warnings: jsonb("warnings").$type<string[]>().notNull(),
  executions: integer("executions").notNull(),
  openLots: integer("open_lots").notNull(),
  campaigns: integer("campaigns").notNull(),
});
