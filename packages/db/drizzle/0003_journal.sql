CREATE TABLE "position_note" (
	"user_id" text NOT NULL,
	"underlying_key" text NOT NULL,
	"symbol" text NOT NULL,
	"risk_class" text,
	"sector" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "position_note_user_id_underlying_key_pk" PRIMARY KEY("user_id","underlying_key"),
	CONSTRAINT "position_note_risk_class_len" CHECK (char_length("position_note"."risk_class") <= 40),
	CONSTRAINT "position_note_sector_len" CHECK (char_length("position_note"."sector") <= 80)
);
--> statement-breakpoint
CREATE TABLE "trade_note" (
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"ref_key" text NOT NULL,
	"mood" smallint,
	"comment" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_note_user_id_kind_ref_key_pk" PRIMARY KEY("user_id","kind","ref_key"),
	CONSTRAINT "trade_note_kind" CHECK ("trade_note"."kind" in ('order', 'cash')),
	CONSTRAINT "trade_note_mood_range" CHECK ("trade_note"."mood" between 1 and 10),
	CONSTRAINT "trade_note_comment_len" CHECK (char_length("trade_note"."comment") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "position_note" ADD CONSTRAINT "position_note_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_note" ADD CONSTRAINT "trade_note_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;