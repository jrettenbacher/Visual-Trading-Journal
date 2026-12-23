CREATE TABLE "strategy_grid" (
	"strategy_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"underlying_key" text NOT NULL,
	"started_on" date NOT NULL,
	"initial" numeric NOT NULL,
	"step" numeric NOT NULL,
	"levels" smallint NOT NULL,
	"contracts_per_level" smallint NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "strategy_grid_strategy_id_account_id_underlying_key_started_on_pk" PRIMARY KEY("strategy_id","account_id","underlying_key","started_on"),
	CONSTRAINT "strategy_grid_range" CHECK ("strategy_grid"."initial" > 0 and "strategy_grid"."step" > 0 and "strategy_grid"."step" < 1 and "strategy_grid"."levels" between 1 and 50 and "strategy_grid"."contracts_per_level" between 1 and 100),
	CONSTRAINT "strategy_grid_note_len" CHECK (char_length("strategy_grid"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "strategy_grid" ADD CONSTRAINT "strategy_grid_strategy_id_strategy_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategy"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_grid" ADD CONSTRAINT "strategy_grid_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "strategy_grid_account_idx" ON "strategy_grid" USING btree ("account_id");