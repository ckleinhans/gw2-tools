ALTER TABLE "container_drops" ADD COLUMN "observed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "container_drops" ADD COLUMN "method" text;--> statement-breakpoint
ALTER TABLE "salvage_entries" ADD COLUMN "observed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "salvage_entries" ADD COLUMN "method" text;