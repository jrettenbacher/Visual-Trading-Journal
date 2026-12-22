CREATE TABLE "market_quote" (
	"symbol" text PRIMARY KEY NOT NULL,
	"price" numeric NOT NULL,
	"currency" text NOT NULL,
	"quoted_at" timestamp with time zone NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
