import {
  type AnyPgColumn,
  bigserial,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { brokerAccount, flexConnection } from "./domain.ts";

/**
 * Importierte Flex-Daten.
 *
 * Rohebene: jede abgerufene XML-Datei komprimiert und unverändert
 * (`raw_statement`), dazu ein Protokoll je Abruf (`import_run`).
 * Faktenebene: normalisierte Zeilen je Depot, idempotent per Upsert über
 * (Depot, ibkr_key). ibkr_key ist die IBKR-ID der Zeile (tradeID,
 * transactionID, conid …) oder, wo IBKR keine liefert, ein Hash über alle
 * Attribute. Jede Zeile behält alle Attribute in `raw`.
 */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

const money = (name: string) => numeric(name);
const localDateTime = (name: string) => timestamp(name, { mode: "string" });

export const importStatus = pgEnum("import_status", ["running", "success", "duplicate", "failed"]);
export const importMode = pgEnum("import_mode", ["daily", "backfill"]);

/** Zeitpunkte der Anfragen an IBKR je Verbindung, für die Drosselung über Prozesse hinweg. */
export const flexRequest = pgTable(
  "flex_request",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => flexConnection.id, { onDelete: "cascade" }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("flex_request_connection_time_idx").on(t.connectionId, t.requestedAt)],
);

export const rawStatement = pgTable(
  "raw_statement",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    connectionId: uuid("connection_id").references(() => flexConnection.id, {
      onDelete: "set null",
    }),
    /** SHA-256 der unkomprimierten XML-Datei (hex). */
    sha256: text("sha256").notNull(),
    fromDate: date("from_date"),
    toDate: date("to_date"),
    referenceCode: text("reference_code"),
    /** XML gzip-komprimiert, nie verändert. */
    xmlGzip: bytea("xml_gzip").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("raw_statement_sha256_uq").on(t.sha256)],
);

export const importRun = pgTable(
  "import_run",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => flexConnection.id, { onDelete: "cascade" }),
    mode: importMode("mode").notNull(),
    fromDate: date("from_date").notNull(),
    toDate: date("to_date").notNull(),
    status: importStatus("status").notNull().default("running"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    rawStatementId: uuid("raw_statement_id").references(() => rawStatement.id, {
      onDelete: "set null",
    }),
    /** Zeilen je Abschnitt, unbekannte Felder, übersprungene Elemente. */
    stats: jsonb("stats").$type<Record<string, unknown>>(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("import_run_connection_range_idx").on(t.connectionId, t.fromDate, t.toDate),
    index("import_run_started_idx").on(t.startedAt),
  ],
);

/** Stammdaten je Kontrakt (conid ist bei IBKR global eindeutig). */
export const instrument = pgTable(
  "instrument",
  {
    conid: text("conid").primaryKey(),
    assetCategory: text("asset_category"),
    symbol: text("symbol"),
    description: text("description"),
    currency: text("currency"),
    isin: text("isin"),
    listingExchange: text("listing_exchange"),
    multiplier: numeric("multiplier"),
    strike: numeric("strike"),
    expiry: date("expiry"),
    putCall: text("put_call"),
    underlyingConid: text("underlying_conid"),
    underlyingSymbol: text("underlying_symbol"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index("instrument_underlying_idx").on(t.underlyingConid)],
);

/** Gemeinsame Spalten aller Faktentabellen je Depot. */
function factColumns() {
  return {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references((): AnyPgColumn => brokerAccount.id, { onDelete: "cascade" }),
    ibkrKey: text("ibkr_key").notNull(),
    /** Letzte Rohdatei, aus der die Zeile stammt. */
    rawStatementId: uuid("raw_statement_id").references(() => rawStatement.id, {
      onDelete: "set null",
    }),
    raw: jsonb("raw").$type<Record<string, string>>().notNull(),
    importedAt: timestamp("imported_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  };
}

export const trade = pgTable(
  "trade",
  {
    ...factColumns(),
    conid: text("conid").notNull(),
    tradeId: text("trade_id"),
    transactionId: text("transaction_id"),
    ibOrderId: text("ib_order_id"),
    ibExecId: text("ib_exec_id"),
    origTradeId: text("orig_trade_id"),
    transactionType: text("transaction_type"),
    assetCategory: text("asset_category"),
    symbol: text("symbol"),
    currency: text("currency"),
    tradeDate: date("trade_date"),
    dateTime: localDateTime("date_time"),
    settleDate: date("settle_date"),
    buySell: text("buy_sell"),
    openCloseIndicator: text("open_close_indicator"),
    quantity: numeric("quantity"),
    tradePrice: numeric("trade_price"),
    tradeMoney: money("trade_money"),
    proceeds: money("proceeds"),
    taxes: money("taxes"),
    ibCommission: money("ib_commission"),
    ibCommissionCurrency: text("ib_commission_currency"),
    netCash: money("net_cash"),
    cost: money("cost"),
    fifoPnlRealized: money("fifo_pnl_realized"),
    mtmPnl: money("mtm_pnl"),
    closePrice: numeric("close_price"),
    fxRateToBase: numeric("fx_rate_to_base"),
    notes: text("notes"),
    orderType: text("order_type"),
    exchange: text("exchange"),
  },
  (t) => [
    uniqueIndex("trade_account_key_uq").on(t.accountId, t.ibkrKey),
    index("trade_account_date_idx").on(t.accountId, t.tradeDate),
    index("trade_conid_idx").on(t.conid),
  ],
);

/**
 * Handelsbestätigungen des laufenden Tages (Flex-Query-Typ TCF), roh mit den
 * Feldnamen der Bestätigung. Vorläufig: sobald die Tagesabrechnung den Tag
 * abdeckt, zählt nur noch `trade`; der Worker löscht abgedeckte Zeilen.
 */
export const tradeConfirm = pgTable(
  "trade_confirm",
  {
    ...factColumns(),
    conid: text("conid").notNull(),
    tradeDate: date("trade_date"),
  },
  (t) => [
    uniqueIndex("trade_confirm_account_key_uq").on(t.accountId, t.ibkrKey),
    index("trade_confirm_account_date_idx").on(t.accountId, t.tradeDate),
  ],
);

/** Von IBKR geschlossene FIFO-Lots, zum Abgleich mit dem eigenen FIFO (M2). */
export const ibkrClosedLot = pgTable(
  "ibkr_closed_lot",
  {
    ...factColumns(),
    conid: text("conid").notNull(),
    tradeId: text("trade_id"),
    tradeDate: date("trade_date"),
    dateTime: localDateTime("date_time"),
    openDateTime: localDateTime("open_date_time"),
    buySell: text("buy_sell"),
    quantity: numeric("quantity"),
    tradePrice: numeric("trade_price"),
    cost: money("cost"),
    fifoPnlRealized: money("fifo_pnl_realized"),
    currency: text("currency"),
    fxRateToBase: numeric("fx_rate_to_base"),
  },
  (t) => [uniqueIndex("ibkr_closed_lot_account_key_uq").on(t.accountId, t.ibkrKey)],
);

/** Ausübung, Zuteilung und Verfall von Optionen (OptionEAE). */
export const optionEvent = pgTable(
  "option_event",
  {
    ...factColumns(),
    conid: text("conid").notNull(),
    date: date("date"),
    transactionType: text("transaction_type"),
    quantity: numeric("quantity"),
    tradePrice: numeric("trade_price"),
    markPrice: numeric("mark_price"),
    proceeds: money("proceeds"),
    commissionsAndTax: money("commissions_and_tax"),
    costBasis: money("cost_basis"),
    realizedPnl: money("realized_pnl"),
    tradeId: text("trade_id"),
    currency: text("currency"),
    fxRateToBase: numeric("fx_rate_to_base"),
  },
  (t) => [uniqueIndex("option_event_account_key_uq").on(t.accountId, t.ibkrKey)],
);

export const cashTransaction = pgTable(
  "cash_transaction",
  {
    ...factColumns(),
    conid: text("conid"),
    symbol: text("symbol"),
    currency: text("currency").notNull(),
    type: text("type"),
    description: text("description"),
    amount: money("amount").notNull(),
    dateTime: localDateTime("date_time"),
    settleDate: date("settle_date"),
    reportDate: date("report_date"),
    exDate: date("ex_date"),
    transactionId: text("transaction_id"),
    actionId: text("action_id"),
    levelOfDetail: text("level_of_detail"),
    fxRateToBase: numeric("fx_rate_to_base"),
  },
  (t) => [
    uniqueIndex("cash_transaction_account_key_uq").on(t.accountId, t.ibkrKey),
    index("cash_transaction_account_date_idx").on(t.accountId, t.reportDate),
  ],
);

export const corporateAction = pgTable(
  "corporate_action",
  {
    ...factColumns(),
    conid: text("conid").notNull(),
    actionId: text("action_id"),
    transactionId: text("transaction_id"),
    type: text("type"),
    description: text("description"),
    reportDate: date("report_date"),
    dateTime: localDateTime("date_time"),
    quantity: numeric("quantity"),
    amount: money("amount"),
    proceeds: money("proceeds"),
    value: money("value"),
    fifoPnlRealized: money("fifo_pnl_realized"),
    currency: text("currency"),
    fxRateToBase: numeric("fx_rate_to_base"),
  },
  (t) => [uniqueIndex("corporate_action_account_key_uq").on(t.accountId, t.ibkrKey)],
);

/** Depotüberträge, auch interne zwischen Unterkonten eines Masters. */
export const transfer = pgTable(
  "transfer",
  {
    ...factColumns(),
    conid: text("conid"),
    transactionId: text("transaction_id"),
    type: text("type"),
    direction: text("direction"),
    date: date("date"),
    quantity: numeric("quantity"),
    transferPrice: numeric("transfer_price"),
    positionAmount: money("position_amount"),
    positionAmountInBase: money("position_amount_in_base"),
    cashTransfer: money("cash_transfer"),
    /** Gegenkonto bei IBKR (bei internen Überträgen eines unserer Depots). */
    counterpartyAccount: text("counterparty_account"),
    currency: text("currency"),
    fxRateToBase: numeric("fx_rate_to_base"),
  },
  (t) => [uniqueIndex("transfer_account_key_uq").on(t.accountId, t.ibkrKey)],
);

/** Positionen laut IBKR je Stichtag, zum Abgleich mit den berechneten Lots. */
export const positionSnapshot = pgTable(
  "position_snapshot",
  {
    ...factColumns(),
    reportDate: date("report_date").notNull(),
    conid: text("conid").notNull(),
    side: text("side"),
    levelOfDetail: text("level_of_detail"),
    position: numeric("position").notNull(),
    markPrice: numeric("mark_price"),
    positionValue: money("position_value"),
    costBasisPrice: numeric("cost_basis_price"),
    costBasisMoney: money("cost_basis_money"),
    fifoPnlUnrealized: money("fifo_pnl_unrealized"),
    currency: text("currency"),
    fxRateToBase: numeric("fx_rate_to_base"),
    openDateTime: localDateTime("open_date_time"),
  },
  (t) => [
    uniqueIndex("position_snapshot_account_key_uq").on(t.accountId, t.ibkrKey),
    index("position_snapshot_account_date_idx").on(t.accountId, t.reportDate),
  ],
);

/** Depotwert je Tag in Basiswährung (EquitySummaryByReportDateInBase). */
export const navSnapshot = pgTable(
  "nav_snapshot",
  {
    ...factColumns(),
    reportDate: date("report_date").notNull(),
    currency: text("currency"),
    cash: money("cash"),
    stock: money("stock"),
    options: money("options"),
    bonds: money("bonds"),
    funds: money("funds"),
    interestAccruals: money("interest_accruals"),
    dividendAccruals: money("dividend_accruals"),
    total: money("total").notNull(),
    totalLong: money("total_long"),
    totalShort: money("total_short"),
  },
  (t) => [uniqueIndex("nav_snapshot_account_key_uq").on(t.accountId, t.ibkrKey)],
);

/** Veränderung des Depotwerts über den Abfragezeitraum (ChangeInNAV). */
export const navChange = pgTable(
  "nav_change",
  {
    ...factColumns(),
    fromDate: date("from_date"),
    toDate: date("to_date"),
    currency: text("currency"),
    startingValue: money("starting_value"),
    endingValue: money("ending_value"),
    mtm: money("mtm"),
    realized: money("realized"),
    depositsWithdrawals: money("deposits_withdrawals"),
    dividends: money("dividends"),
    withholdingTax: money("withholding_tax"),
    interest: money("interest"),
    commissions: money("commissions"),
    twr: numeric("twr"),
  },
  (t) => [uniqueIndex("nav_change_account_key_uq").on(t.accountId, t.ibkrKey)],
);

/** Umrechnungskurse von IBKR je Tag (ConversionRates). Ein Kurs ist der Preis einer Einheit `from` in `to`. */
export const fxRate = pgTable(
  "fx_rate",
  {
    reportDate: date("report_date").notNull(),
    fromCurrency: text("from_currency").notNull(),
    toCurrency: text("to_currency").notNull(),
    rate: numeric("rate").notNull(),
    source: text("source").notNull().default("ibkr"),
  },
  (t) => [primaryKey({ columns: [t.reportDate, t.fromCurrency, t.toCurrency] })],
);
