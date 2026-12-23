CREATE TABLE "strategy" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"summary" text,
	"documentation" text,
	"doc_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "strategy_name_len" CHECK (char_length("strategy"."name") between 1 and 60),
	CONSTRAINT "strategy_summary_len" CHECK (char_length("strategy"."summary") <= 500),
	CONSTRAINT "strategy_documentation_len" CHECK (char_length("strategy"."documentation") <= 100000),
	CONSTRAINT "strategy_doc_url_len" CHECK (char_length("strategy"."doc_url") <= 500)
);
--> statement-breakpoint
CREATE TABLE "strategy_assignment" (
	"account_id" uuid NOT NULL,
	"underlying_key" text NOT NULL,
	"strategy_id" uuid NOT NULL,
	"symbol" text NOT NULL,
	"since" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "strategy_assignment_account_id_underlying_key_pk" PRIMARY KEY("account_id","underlying_key")
);
--> statement-breakpoint
ALTER TABLE "strategy" ADD CONSTRAINT "strategy_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_assignment" ADD CONSTRAINT "strategy_assignment_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategy_assignment" ADD CONSTRAINT "strategy_assignment_strategy_id_strategy_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "public"."strategy"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "strategy_user_name_idx" ON "strategy" USING btree ("user_id",lower("name"));--> statement-breakpoint
CREATE INDEX "strategy_assignment_strategy_idx" ON "strategy_assignment" USING btree ("strategy_id");