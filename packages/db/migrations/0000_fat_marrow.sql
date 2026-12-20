CREATE TABLE "app_state" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "computed_costs" (
	"item_id" integer PRIMARY KEY NOT NULL,
	"recipe_id" integer,
	"method" text NOT NULL,
	"cost_to_craft" bigint,
	"direct_buy" bigint,
	"sell_value" bigint,
	"profit" bigint,
	"breakdown" jsonb,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "container_drops" (
	"id" serial PRIMARY KEY NOT NULL,
	"container_item_id" integer NOT NULL,
	"drop_item_id" integer,
	"currency_id" text,
	"average_count" double precision NOT NULL,
	"sample_size" integer,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "currencies" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"icon" text
);
--> statement-breakpoint
CREATE TABLE "exchange_rates" (
	"id" serial PRIMARY KEY NOT NULL,
	"pair" text NOT NULL,
	"quantity" bigint NOT NULL,
	"coins_per_gem" double precision NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exchange_recipes" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"outputs" jsonb NOT NULL,
	"source" text DEFAULT 'wiki' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "forge_ingredients" (
	"forge_recipe_id" integer NOT NULL,
	"position" integer NOT NULL,
	"item_id" integer,
	"currency_id" text,
	"count" integer NOT NULL,
	CONSTRAINT "forge_ingredients_forge_recipe_id_position_pk" PRIMARY KEY("forge_recipe_id","position"),
	CONSTRAINT "forge_ingredient_xor" CHECK (("forge_ingredients"."item_id" IS NULL) <> ("forge_ingredients"."currency_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "forge_recipes" (
	"id" serial PRIMARY KEY NOT NULL,
	"output_item_id" integer NOT NULL,
	"output_count" integer DEFAULT 1 NOT NULL,
	"source" text DEFAULT 'wiki' NOT NULL,
	"notes" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "front_page_rankings" (
	"category" text NOT NULL,
	"rank" integer NOT NULL,
	"item_id" integer NOT NULL,
	"metric" double precision,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "front_page_rankings_category_rank_pk" PRIMARY KEY("category","rank")
);
--> statement-breakpoint
CREATE TABLE "items" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"rarity" text,
	"level" integer DEFAULT 0 NOT NULL,
	"vendor_value" bigint DEFAULT 0 NOT NULL,
	"icon" text,
	"chat_link" text,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"game_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"restrictions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"details" jsonb,
	"tradable" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "job_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job_name" text NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"rows_processed" bigint,
	"error" text,
	"details" jsonb
);
--> statement-breakpoint
CREATE TABLE "price_history" (
	"item_id" integer NOT NULL,
	"resolution" text NOT NULL,
	"bucket_start" timestamp with time zone NOT NULL,
	"buy_price" bigint,
	"sell_price" bigint,
	"buy_quantity" bigint,
	"sell_quantity" bigint,
	CONSTRAINT "price_history_item_id_resolution_bucket_start_pk" PRIMARY KEY("item_id","resolution","bucket_start"),
	CONSTRAINT "history_resolution" CHECK ("price_history"."resolution" IN ('hourly','daily','weekly'))
);
--> statement-breakpoint
CREATE TABLE "prices_current" (
	"item_id" integer PRIMARY KEY NOT NULL,
	"buy_price" bigint,
	"buy_quantity" bigint,
	"sell_price" bigint,
	"sell_quantity" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prices_non_negative" CHECK (coalesce("prices_current"."buy_price",0) >= 0 AND coalesce("prices_current"."sell_price",0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "recipe_ingredients" (
	"recipe_id" integer NOT NULL,
	"position" integer NOT NULL,
	"item_id" integer,
	"currency_id" text,
	"count" integer NOT NULL,
	CONSTRAINT "recipe_ingredients_recipe_id_position_pk" PRIMARY KEY("recipe_id","position"),
	CONSTRAINT "ingredient_item_xor_currency" CHECK (("recipe_ingredients"."item_id" IS NULL) <> ("recipe_ingredients"."currency_id" IS NULL)),
	CONSTRAINT "ingredient_count_positive" CHECK ("recipe_ingredients"."count" > 0)
);
--> statement-breakpoint
CREATE TABLE "recipes" (
	"id" integer PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"output_item_id" integer NOT NULL,
	"output_count" integer DEFAULT 1 NOT NULL,
	"min_rating" integer DEFAULT 0 NOT NULL,
	"disciplines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"chat_link" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "salvage_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"item_id" integer,
	"item_type" text,
	"rarity" text,
	"kit_item_id" integer,
	"result_item_id" integer NOT NULL,
	"average_count" double precision NOT NULL,
	"sample_size" integer,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_offers" (
	"id" serial PRIMARY KEY NOT NULL,
	"item_id" integer NOT NULL,
	"vendor_name" text,
	"currency_id" text,
	"cost_amount" bigint NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"source" text DEFAULT 'wiki' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "computed_costs" ADD CONSTRAINT "computed_costs_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computed_costs" ADD CONSTRAINT "computed_costs_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "container_drops" ADD CONSTRAINT "container_drops_container_item_id_items_id_fk" FOREIGN KEY ("container_item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "container_drops" ADD CONSTRAINT "container_drops_drop_item_id_items_id_fk" FOREIGN KEY ("drop_item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "container_drops" ADD CONSTRAINT "container_drops_currency_id_currencies_id_fk" FOREIGN KEY ("currency_id") REFERENCES "public"."currencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forge_ingredients" ADD CONSTRAINT "forge_ingredients_forge_recipe_id_forge_recipes_id_fk" FOREIGN KEY ("forge_recipe_id") REFERENCES "public"."forge_recipes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forge_ingredients" ADD CONSTRAINT "forge_ingredients_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forge_ingredients" ADD CONSTRAINT "forge_ingredients_currency_id_currencies_id_fk" FOREIGN KEY ("currency_id") REFERENCES "public"."currencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "forge_recipes" ADD CONSTRAINT "forge_recipes_output_item_id_items_id_fk" FOREIGN KEY ("output_item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "front_page_rankings" ADD CONSTRAINT "front_page_rankings_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prices_current" ADD CONSTRAINT "prices_current_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_currency_id_currencies_id_fk" FOREIGN KEY ("currency_id") REFERENCES "public"."currencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_output_item_id_items_id_fk" FOREIGN KEY ("output_item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salvage_entries" ADD CONSTRAINT "salvage_entries_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salvage_entries" ADD CONSTRAINT "salvage_entries_kit_item_id_items_id_fk" FOREIGN KEY ("kit_item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salvage_entries" ADD CONSTRAINT "salvage_entries_result_item_id_items_id_fk" FOREIGN KEY ("result_item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_offers" ADD CONSTRAINT "vendor_offers_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_offers" ADD CONSTRAINT "vendor_offers_currency_id_currencies_id_fk" FOREIGN KEY ("currency_id") REFERENCES "public"."currencies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "container_drops_container_idx" ON "container_drops" USING btree ("container_item_id");--> statement-breakpoint
CREATE INDEX "exchange_rates_pair_time_idx" ON "exchange_rates" USING btree ("pair","recorded_at");--> statement-breakpoint
CREATE INDEX "items_name_idx" ON "items" USING btree ("name");--> statement-breakpoint
CREATE INDEX "items_type_idx" ON "items" USING btree ("type");--> statement-breakpoint
CREATE INDEX "job_runs_job_time_idx" ON "job_runs" USING btree ("job_name","started_at");--> statement-breakpoint
CREATE INDEX "history_bucket_idx" ON "price_history" USING btree ("resolution","bucket_start");--> statement-breakpoint
CREATE INDEX "recipes_output_idx" ON "recipes" USING btree ("output_item_id");--> statement-breakpoint
CREATE INDEX "vendor_offers_item_idx" ON "vendor_offers" USING btree ("item_id");