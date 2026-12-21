CREATE TABLE "campaign_start" (
	"account_id" uuid NOT NULL,
	"ibkr_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_start_account_id_ibkr_key_pk" PRIMARY KEY("account_id","ibkr_key")
);
--> statement-breakpoint
ALTER TABLE "campaign_start" ADD CONSTRAINT "campaign_start_account_id_broker_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."broker_account"("id") ON DELETE cascade ON UPDATE no action;