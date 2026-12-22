CREATE TABLE "trade_confirm" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"raw_statement_id" uuid,
	"raw" jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"conid" text NOT NULL,
	"trade_date" date
);
--> statement-breakpoint
ALTER TABLE "flex_connection" ADD COLUMN "last_confirm_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "flex_connection" ADD COLUMN "last_confirm_error" text;--> statement-breakpoint
ALTER TABLE "trade_confirm" ADD CONSTRAINT "trade_confirm_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_confirm" ADD CONSTRAINT "trade_confirm_raw_statement_id_raw_statement_id_fk" FOREIGN KEY ("raw_statement_id") REFERENCES "public"."raw_statement"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trade_confirm_account_key_uq" ON "trade_confirm" USING btree ("account_id","ibkr_key");--> statement-breakpoint
CREATE INDEX "trade_confirm_account_date_idx" ON "trade_confirm" USING btree ("account_id","trade_date");