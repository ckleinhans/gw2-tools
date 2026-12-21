CREATE TABLE "container_contents" (
	"id" serial PRIMARY KEY NOT NULL,
	"container_item_id" integer NOT NULL,
	"drop_item_id" integer,
	"currency_id" text,
	"chance" text NOT NULL,
	"quantity_min" integer DEFAULT 1 NOT NULL,
	"quantity_max" integer DEFAULT 1 NOT NULL,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "container_content_xor" CHECK (("container_contents"."drop_item_id" IS NULL) <> ("container_contents"."currency_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "container_contents" ADD CONSTRAINT "container_contents_container_item_id_items_id_fk" FOREIGN KEY ("container_item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "container_contents" ADD CONSTRAINT "container_contents_drop_item_id_items_id_fk" FOREIGN KEY ("drop_item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "container_contents" ADD CONSTRAINT "container_contents_currency_id_currencies_id_fk" FOREIGN KEY ("currency_id") REFERENCES "public"."currencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "container_contents_container_idx" ON "container_contents" USING btree ("container_item_id");