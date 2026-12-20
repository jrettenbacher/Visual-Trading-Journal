CREATE TABLE "account_check" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"positions_as_of" date,
	"ok" boolean NOT NULL,
	"position_diffs" jsonb NOT NULL,
	"realized_diffs" jsonb NOT NULL,
	"warnings" jsonb NOT NULL,
	"executions" integer NOT NULL,
	"open_lots" integer NOT NULL,
	"campaigns" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"campaign_key" text NOT NULL,
	"underlying_key" text NOT NULL,
	"symbol" text NOT NULL,
	"currency" text NOT NULL,
	"status" text NOT NULL,
	"first_date_time" timestamp NOT NULL,
	"last_date_time" timestamp NOT NULL,
	"holding_days" integer NOT NULL,
	"order_count" integer NOT NULL,
	"cashflow_total" numeric NOT NULL,
	"cashflow_options" numeric NOT NULL,
	"cashflow_stocks" numeric NOT NULL,
	"realized" numeric NOT NULL,
	"realized_base" numeric NOT NULL,
	"stock_quantity" numeric NOT NULL,
	"stock_cost" numeric NOT NULL,
	"avg_cost" numeric,
	"effective_cost" numeric,
	"next_expiry" date,
	"bound" numeric NOT NULL,
	"invested_long" numeric NOT NULL,
	"invested_short" numeric NOT NULL,
	"market_value" numeric,
	"profit" numeric,
	"legs" jsonb NOT NULL,
	"option_stats" jsonb NOT NULL,
	"execution_keys" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"conid" text NOT NULL,
	"open_key" text NOT NULL,
	"open_date_time" timestamp NOT NULL,
	"side" text NOT NULL,
	"original_quantity" numeric NOT NULL,
	"quantity" numeric NOT NULL,
	"cost" numeric NOT NULL,
	"cost_base" numeric NOT NULL,
	"currency" text NOT NULL,
	"from_transfer" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lot_closing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"conid" text NOT NULL,
	"close_key" text NOT NULL,
	"open_key" text NOT NULL,
	"open_date_time" timestamp NOT NULL,
	"close_date_time" timestamp NOT NULL,
	"close_date" date NOT NULL,
	"side" text NOT NULL,
	"outcome" text NOT NULL,
	"quantity" numeric NOT NULL,
	"cost" numeric NOT NULL,
	"proceeds" numeric NOT NULL,
	"realized" numeric NOT NULL,
	"realized_base" numeric NOT NULL,
	"currency" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_check" ADD CONSTRAINT "account_check_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lot" ADD CONSTRAINT "lot_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lot_closing" ADD CONSTRAINT "lot_closing_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_account_key_uq" ON "campaign" USING btree ("account_id","campaign_key");--> statement-breakpoint
CREATE INDEX "campaign_account_status_idx" ON "campaign" USING btree ("account_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "lot_account_open_key_uq" ON "lot" USING btree ("account_id","conid","open_key");--> statement-breakpoint
CREATE INDEX "lot_account_idx" ON "lot" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lot_closing_account_keys_uq" ON "lot_closing" USING btree ("account_id","conid","close_key","open_key");--> statement-breakpoint
CREATE INDEX "lot_closing_account_date_idx" ON "lot_closing" USING btree ("account_id","close_date");