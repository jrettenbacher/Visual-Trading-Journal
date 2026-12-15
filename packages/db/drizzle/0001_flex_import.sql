CREATE TYPE "public"."flex_connection_status" AS ENUM('new', 'ok', 'error');--> statement-breakpoint
CREATE TYPE "public"."import_mode" AS ENUM('daily', 'backfill');--> statement-breakpoint
CREATE TYPE "public"."import_status" AS ENUM('running', 'success', 'duplicate', 'failed');--> statement-breakpoint
CREATE TABLE "cash_transaction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"raw_statement_id" uuid,
	"raw" jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conid" text,
	"symbol" text,
	"currency" text NOT NULL,
	"type" text,
	"description" text,
	"amount" numeric NOT NULL,
	"date_time" timestamp,
	"settle_date" date,
	"report_date" date,
	"ex_date" date,
	"transaction_id" text,
	"action_id" text,
	"level_of_detail" text,
	"fx_rate_to_base" numeric
);
--> statement-breakpoint
CREATE TABLE "corporate_action" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"raw_statement_id" uuid,
	"raw" jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conid" text NOT NULL,
	"action_id" text,
	"transaction_id" text,
	"type" text,
	"description" text,
	"report_date" date,
	"date_time" timestamp,
	"quantity" numeric,
	"amount" numeric,
	"proceeds" numeric,
	"value" numeric,
	"fifo_pnl_realized" numeric,
	"currency" text,
	"fx_rate_to_base" numeric
);
--> statement-breakpoint
CREATE TABLE "flex_request" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"connection_id" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fx_rate" (
	"report_date" date NOT NULL,
	"from_currency" text NOT NULL,
	"to_currency" text NOT NULL,
	"rate" numeric NOT NULL,
	"source" text DEFAULT 'ibkr' NOT NULL,
	CONSTRAINT "fx_rate_report_date_from_currency_to_currency_pk" PRIMARY KEY("report_date","from_currency","to_currency")
);
--> statement-breakpoint
CREATE TABLE "ibkr_closed_lot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"raw_statement_id" uuid,
	"raw" jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conid" text NOT NULL,
	"trade_id" text,
	"trade_date" date,
	"date_time" timestamp,
	"open_date_time" timestamp,
	"buy_sell" text,
	"quantity" numeric,
	"trade_price" numeric,
	"cost" numeric,
	"fifo_pnl_realized" numeric,
	"currency" text,
	"fx_rate_to_base" numeric
);
--> statement-breakpoint
CREATE TABLE "import_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"mode" "import_mode" NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"status" "import_status" DEFAULT 'running' NOT NULL,
	"error_code" text,
	"error_message" text,
	"raw_statement_id" uuid,
	"stats" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "instrument" (
	"conid" text PRIMARY KEY NOT NULL,
	"asset_category" text,
	"symbol" text,
	"description" text,
	"currency" text,
	"isin" text,
	"listing_exchange" text,
	"multiplier" numeric,
	"strike" numeric,
	"expiry" date,
	"put_call" text,
	"underlying_conid" text,
	"underlying_symbol" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nav_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"raw_statement_id" uuid,
	"raw" jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"from_date" date,
	"to_date" date,
	"currency" text,
	"starting_value" numeric,
	"ending_value" numeric,
	"mtm" numeric,
	"realized" numeric,
	"deposits_withdrawals" numeric,
	"dividends" numeric,
	"withholding_tax" numeric,
	"interest" numeric,
	"commissions" numeric,
	"twr" numeric
);
--> statement-breakpoint
CREATE TABLE "nav_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"raw_statement_id" uuid,
	"raw" jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"report_date" date NOT NULL,
	"currency" text,
	"cash" numeric,
	"stock" numeric,
	"options" numeric,
	"bonds" numeric,
	"funds" numeric,
	"interest_accruals" numeric,
	"dividend_accruals" numeric,
	"total" numeric NOT NULL,
	"total_long" numeric,
	"total_short" numeric
);
--> statement-breakpoint
CREATE TABLE "option_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"raw_statement_id" uuid,
	"raw" jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conid" text NOT NULL,
	"date" date,
	"transaction_type" text,
	"quantity" numeric,
	"trade_price" numeric,
	"mark_price" numeric,
	"proceeds" numeric,
	"commissions_and_tax" numeric,
	"cost_basis" numeric,
	"realized_pnl" numeric,
	"trade_id" text,
	"currency" text,
	"fx_rate_to_base" numeric
);
--> statement-breakpoint
CREATE TABLE "position_snapshot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"raw_statement_id" uuid,
	"raw" jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"report_date" date NOT NULL,
	"conid" text NOT NULL,
	"side" text,
	"level_of_detail" text,
	"position" numeric NOT NULL,
	"mark_price" numeric,
	"position_value" numeric,
	"cost_basis_price" numeric,
	"cost_basis_money" numeric,
	"fifo_pnl_unrealized" numeric,
	"currency" text,
	"fx_rate_to_base" numeric,
	"open_date_time" timestamp
);
--> statement-breakpoint
CREATE TABLE "raw_statement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid,
	"sha256" text NOT NULL,
	"from_date" date,
	"to_date" date,
	"reference_code" text,
	"xml_gzip" "bytea" NOT NULL,
	"size_bytes" integer NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trade" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"raw_statement_id" uuid,
	"raw" jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conid" text NOT NULL,
	"trade_id" text,
	"transaction_id" text,
	"ib_order_id" text,
	"ib_exec_id" text,
	"orig_trade_id" text,
	"transaction_type" text,
	"asset_category" text,
	"symbol" text,
	"currency" text,
	"trade_date" date,
	"date_time" timestamp,
	"settle_date" date,
	"buy_sell" text,
	"open_close_indicator" text,
	"quantity" numeric,
	"trade_price" numeric,
	"trade_money" numeric,
	"proceeds" numeric,
	"taxes" numeric,
	"ib_commission" numeric,
	"ib_commission_currency" text,
	"net_cash" numeric,
	"cost" numeric,
	"fifo_pnl_realized" numeric,
	"mtm_pnl" numeric,
	"close_price" numeric,
	"fx_rate_to_base" numeric,
	"notes" text,
	"order_type" text,
	"exchange" text
);
--> statement-breakpoint
CREATE TABLE "transfer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"raw_statement_id" uuid,
	"raw" jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conid" text,
	"transaction_id" text,
	"type" text,
	"direction" text,
	"date" date,
	"quantity" numeric,
	"transfer_price" numeric,
	"position_amount" numeric,
	"position_amount_in_base" numeric,
	"cash_transfer" numeric,
	"counterparty_account" text,
	"currency" text,
	"fx_rate_to_base" numeric
);
--> statement-breakpoint
ALTER TABLE "flex_connection" ADD COLUMN "master_account_id" text;--> statement-breakpoint
ALTER TABLE "flex_connection" ADD COLUMN "history_start" date;--> statement-breakpoint
ALTER TABLE "flex_connection" ADD COLUMN "status" "flex_connection_status" DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE "flex_connection" ADD COLUMN "last_error_code" text;--> statement-breakpoint
ALTER TABLE "flex_connection" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "flex_connection" ADD COLUMN "last_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "flex_connection" ADD COLUMN "last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "flex_connection" ADD COLUMN "backfill_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cash_transaction" ADD CONSTRAINT "cash_transaction_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_transaction" ADD CONSTRAINT "cash_transaction_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_action" ADD CONSTRAINT "corporate_action_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_action" ADD CONSTRAINT "corporate_action_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flex_request" ADD CONSTRAINT "flex_request_connection_id_flex_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."flex_connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ibkr_closed_lot" ADD CONSTRAINT "ibkr_closed_lot_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ibkr_closed_lot" ADD CONSTRAINT "ibkr_closed_lot_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_run" ADD CONSTRAINT "import_run_connection_id_flex_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."flex_connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_run" ADD CONSTRAINT "import_run_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nav_change" ADD CONSTRAINT "nav_change_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nav_change" ADD CONSTRAINT "nav_change_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nav_snapshot" ADD CONSTRAINT "nav_snapshot_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nav_snapshot" ADD CONSTRAINT "nav_snapshot_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_event" ADD CONSTRAINT "option_event_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_event" ADD CONSTRAINT "option_event_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_snapshot" ADD CONSTRAINT "position_snapshot_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_snapshot" ADD CONSTRAINT "position_snapshot_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_statement" ADD CONSTRAINT "raw_statement_connection_id_flex_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."flex_connection"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade" ADD CONSTRAINT "trade_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade" ADD CONSTRAINT "trade_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_transaction_account_key_uq" ON "cash_transaction" USING btree ("account_id","ibkr_key");--> statement-breakpoint
CREATE INDEX "cash_transaction_account_date_idx" ON "cash_transaction" USING btree ("account_id","report_date");--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_action_account_key_uq" ON "corporate_action" USING btree ("account_id","ibkr_key");--> statement-breakpoint
CREATE INDEX "flex_request_connection_time_idx" ON "flex_request" USING btree ("connection_id","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ibkr_closed_lot_account_key_uq" ON "ibkr_closed_lot" USING btree ("account_id","ibkr_key");--> statement-breakpoint
CREATE INDEX "import_run_connection_range_idx" ON "import_run" USING btree ("connection_id","from_date","to_date");--> statement-breakpoint
CREATE INDEX "import_run_started_idx" ON "import_run" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "instrument_underlying_idx" ON "instrument" USING btree ("underlying_conid");--> statement-breakpoint
CREATE UNIQUE INDEX "nav_change_account_key_uq" ON "nav_change" USING btree ("account_id","ibkr_key");--> statement-breakpoint
CREATE UNIQUE INDEX "nav_snapshot_account_key_uq" ON "nav_snapshot" USING btree ("account_id","ibkr_key");--> statement-breakpoint
CREATE UNIQUE INDEX "option_event_account_key_uq" ON "option_event" USING btree ("account_id","ibkr_key");--> statement-breakpoint
CREATE UNIQUE INDEX "position_snapshot_account_key_uq" ON "position_snapshot" USING btree ("account_id","ibkr_key");--> statement-breakpoint
CREATE INDEX "position_snapshot_account_date_idx" ON "position_snapshot" USING btree ("account_id","report_date");--> statement-breakpoint
CREATE UNIQUE INDEX "raw_statement_sha256_uq" ON "raw_statement" USING btree ("sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "trade_account_key_uq" ON "trade" USING btree ("account_id","ibkr_key");--> statement-breakpoint
CREATE INDEX "trade_account_date_idx" ON "trade" USING btree ("account_id","trade_date");--> statement-breakpoint
CREATE INDEX "trade_conid_idx" ON "trade" USING btree ("conid");--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_account_key_uq" ON "transfer" USING btree ("account_id","ibkr_key");--> statement-breakpoint
ALTER TABLE "flex_connection" ADD CONSTRAINT "flex_connection_master_has_account" CHECK (("flex_connection"."kind" = 'master') = ("flex_connection"."master_account_id" IS NOT NULL));