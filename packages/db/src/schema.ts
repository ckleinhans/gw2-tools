import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Integer copper. Bigint: solver totals can exceed 2^31. */
const copper = (name: string) => bigint(name, { mode: "number" });
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const items = pgTable(
  "items",
  {
    id: integer("id").primaryKey(), // GW2 API item id
    name: text("name").notNull(),
    type: text("type").notNull(),
    rarity: text("rarity"),
    level: integer("level").notNull().default(0),
    vendorValue: copper("vendor_value").notNull().default(0),
    icon: text("icon"),
    chatLink: text("chat_link"),
    flags: jsonb("flags").$type<string[]>().notNull().default([]),
    gameTypes: jsonb("game_types").$type<string[]>().notNull().default([]),
    restrictions: jsonb("restrictions").$type<string[]>().notNull().default([]),
    details: jsonb("details").$type<Record<string, unknown>>(),
    tradable: boolean("tradable").notNull().default(false),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("items_name_idx").on(t.name),
    index("items_type_idx").on(t.type),
    // Trigram index for item search (substring + similarity). Requires
    // the pg_trgm extension; the migration creates it before the index.
    index("items_name_trgm_idx").using(
      "gin",
      sql`lower(${t.name}) gin_trgm_ops`,
    ),
  ],
);

export const currencies = pgTable("currencies", {
  id: text("id").primaryKey(), // slug, e.g. "karma"
  name: text("name").notNull(),
  icon: text("icon"),
});

export const recipes = pgTable(
  "recipes",
  {
    id: integer("id").primaryKey(), // GW2 API recipe id
    type: text("type").notNull(),
    outputItemId: integer("output_item_id")
      .notNull()
      .references(() => items.id),
    outputCount: integer("output_count").notNull().default(1),
    minRating: integer("min_rating").notNull().default(0),
    disciplines: jsonb("disciplines").$type<string[]>().notNull().default([]),
    flags: jsonb("flags").$type<string[]>().notNull().default([]),
    chatLink: text("chat_link"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("recipes_output_idx").on(t.outputItemId)],
);

export const recipeIngredients = pgTable(
  "recipe_ingredients",
  {
    recipeId: integer("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    itemId: integer("item_id").references(() => items.id),
    currencyId: text("currency_id").references(() => currencies.id),
    count: integer("count").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.recipeId, t.position] }),
    // Item detail "used in" lookup filters by ingredient item.
    index("recipe_ingredients_item_idx").on(t.itemId),
    check(
      "ingredient_item_xor_currency",
      sql`(${t.itemId} IS NULL) <> (${t.currencyId} IS NULL)`,
    ),
    check("ingredient_count_positive", sql`${t.count} > 0`),
  ],
);

export const pricesCurrent = pgTable(
  "prices_current",
  {
    itemId: integer("item_id")
      .primaryKey()
      .references(() => items.id),
    buyPrice: copper("buy_price"),
    buyQuantity: bigint("buy_quantity", { mode: "number" }),
    sellPrice: copper("sell_price"),
    sellQuantity: bigint("sell_quantity", { mode: "number" }),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // getLatestPriceAt orders by updated_at desc limit 1 per page.
    index("prices_current_updated_idx").on(t.updatedAt),
    check(
      "prices_non_negative",
      sql`coalesce(${t.buyPrice},0) >= 0 AND coalesce(${t.sellPrice},0) >= 0`,
    ),
  ],
);

export const priceHistory = pgTable(
  "price_history",
  {
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id),
    resolution: text("resolution").notNull(), // hourly | daily | weekly
    bucketStart: ts("bucket_start").notNull(),
    buyPrice: copper("buy_price"),
    sellPrice: copper("sell_price"),
    buyQuantity: bigint("buy_quantity", { mode: "number" }),
    sellQuantity: bigint("sell_quantity", { mode: "number" }),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.resolution, t.bucketStart] }),
    check(
      "history_resolution",
      sql`${t.resolution} IN ('hourly','daily','weekly')`,
    ),
    index("history_bucket_idx").on(t.resolution, t.bucketStart),
  ],
);

export const computedCosts = pgTable(
  "computed_costs",
  {
    itemId: integer("item_id")
      .primaryKey()
      .references(() => items.id),
    recipeId: integer("recipe_id").references(() => recipes.id),
    method: text("method").notNull(), // craft | buy | vendor | forge | ...
    costToCraft: copper("cost_to_craft"),
    directBuy: copper("direct_buy"),
    sellValue: copper("sell_value"),
    profit: copper("profit"),
    breakdown: jsonb("breakdown").$type<Record<string, unknown>>(),
    computedAt: ts("computed_at").notNull().defaultNow(),
  },
  (t) => [
    // Recipes tool sorts/filters by profit over all computed rows.
    index("computed_costs_profit_idx").on(t.profit),
  ],
);

export const forgeRecipes = pgTable(
  "forge_recipes",
  {
    id: serial("id").primaryKey(),
    outputItemId: integer("output_item_id")
      .notNull()
      .references(() => items.id),
    outputCount: integer("output_count").notNull().default(1),
    source: text("source").notNull().default("wiki"),
    notes: text("notes"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("forge_recipes_output_idx").on(t.outputItemId)],
);

export const forgeIngredients = pgTable(
  "forge_ingredients",
  {
    forgeRecipeId: integer("forge_recipe_id")
      .notNull()
      .references(() => forgeRecipes.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    itemId: integer("item_id").references(() => items.id),
    currencyId: text("currency_id").references(() => currencies.id),
    count: integer("count").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.forgeRecipeId, t.position] }),
    index("forge_ingredients_item_idx").on(t.itemId),
    check(
      "forge_ingredient_xor",
      sql`(${t.itemId} IS NULL) <> (${t.currencyId} IS NULL)`,
    ),
  ],
);

export const vendorOffers = pgTable(
  "vendor_offers",
  {
    id: serial("id").primaryKey(),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id),
    vendorName: text("vendor_name"),
    currencyId: text("currency_id").references(() => currencies.id),
    costAmount: bigint("cost_amount", { mode: "number" }).notNull(),
    quantity: integer("quantity").notNull().default(1),
    source: text("source").notNull().default("wiki"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("vendor_offers_item_idx").on(t.itemId)],
);

export const containerDrops = pgTable(
  "container_drops",
  {
    id: serial("id").primaryKey(),
    containerItemId: integer("container_item_id")
      .notNull()
      .references(() => items.id),
    dropItemId: integer("drop_item_id").references(() => items.id),
    currencyId: text("currency_id").references(() => currencies.id),
    averageCount: doublePrecision("average_count").notNull(),
    sampleSize: integer("sample_size"),
    source: text("source").notNull(), // wiki | curated label (yields)
    /** When the yield was measured; null when the source does not say. */
    observedAt: ts("observed_at"),
    /** How the yield was measured, when recorded. */
    method: text("method"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("container_drops_container_idx").on(t.containerItemId)],
);

/**
 * What can come out of a container (presence, not probability).
 * Primary source is gw2treasures (`source = 'gw2treasures'`, chance
 * Chance/Choice/Guaranteed); wiki fallback rows use chance 'Unknown'.
 * Expected-value yields stay in `container_drops`, since contents
 * carry no drop rates.
 */
export const containerContents = pgTable(
  "container_contents",
  {
    id: serial("id").primaryKey(),
    containerItemId: integer("container_item_id")
      .notNull()
      .references(() => items.id),
    dropItemId: integer("drop_item_id").references(() => items.id),
    currencyId: text("currency_id").references(() => currencies.id),
    chance: text("chance").notNull(), // Chance | Choice | Guaranteed | Unknown
    quantityMin: integer("quantity_min").notNull().default(1),
    quantityMax: integer("quantity_max").notNull().default(1),
    source: text("source").notNull(), // gw2treasures | wiki
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("container_contents_container_idx").on(t.containerItemId),
    check(
      "container_content_xor",
      sql`(${t.dropItemId} IS NULL) <> (${t.currencyId} IS NULL)`,
    ),
  ],
);

export const salvageEntries = pgTable("salvage_entries", {
  id: serial("id").primaryKey(),
  itemId: integer("item_id").references(() => items.id),
  itemType: text("item_type"),
  rarity: text("rarity"),
  kitItemId: integer("kit_item_id").references(() => items.id),
  resultItemId: integer("result_item_id")
    .notNull()
    .references(() => items.id),
  averageCount: doublePrecision("average_count").notNull(),
  sampleSize: integer("sample_size"),
  source: text("source").notNull(),
  /** When the yield was measured; null when the source does not say. */
  observedAt: ts("observed_at"),
  /** How the yield was measured, when recorded. */
  method: text("method"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const exchangeRates = pgTable(
  "exchange_rates",
  {
    id: serial("id").primaryKey(),
    pair: text("pair").notNull(), // gems_to_gold | gold_to_gems
    quantity: bigint("quantity", { mode: "number" }).notNull(),
    coinsPerGem: doublePrecision("coins_per_gem").notNull(),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
  },
  (t) => [index("exchange_rates_pair_time_idx").on(t.pair, t.recordedAt)],
);

export const exchangeRecipes = pgTable("exchange_recipes", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  inputs: jsonb("inputs").$type<unknown[]>().notNull(),
  outputs: jsonb("outputs").$type<unknown[]>().notNull(),
  source: text("source").notNull().default("wiki"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const frontPageRankings = pgTable(
  "front_page_rankings",
  {
    category: text("category").notNull(),
    rank: integer("rank").notNull(),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id),
    metric: doublePrecision("metric"),
    computedAt: ts("computed_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.category, t.rank] })],
);

export const jobRuns = pgTable(
  "job_runs",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    jobName: text("job_name").notNull(),
    status: text("status").notNull(), // running | success | error
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
    rowsProcessed: bigint("rows_processed", { mode: "number" }),
    error: text("error"),
    details: jsonb("details").$type<Record<string, unknown>>(),
  },
  (t) => [index("job_runs_job_time_idx").on(t.jobName, t.startedAt)],
);

export const appState = pgTable("app_state", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export type Item = typeof items.$inferSelect;
export type NewItem = typeof items.$inferInsert;
export type Recipe = typeof recipes.$inferSelect;
export type PriceCurrent = typeof pricesCurrent.$inferSelect;
export type ComputedCost = typeof computedCosts.$inferSelect;
export type JobRun = typeof jobRuns.$inferSelect;
