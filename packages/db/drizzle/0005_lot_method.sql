CREATE TYPE "public"."lot_method" AS ENUM('fifo', 'lofo');--> statement-breakpoint
ALTER TABLE "broker_account" ADD COLUMN "lot_method" "lot_method" DEFAULT 'fifo' NOT NULL;