import {
  appState,
  computedCosts,
  containerContents,
  currencies,
  forgeIngredients,
  forgeRecipes,
  frontPageRankings,
  items,
  priceHistory,
  pricesCurrent,
  recipeIngredients,
  recipes,
  salvageEntries,
  vendorOffers,
  type Db,
} from "@gw2-tools/db";
import { copperToNumber, rational, roundCopper } from "@gw2-tools/core";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import type {
  CostBreakdown,
  ForgeRecipe,
  Freshness,
  HistoryRange,
  ItemAcquisition,
  ItemDetail,
  ItemRecipes,
  ItemSummary,
  MetricKind,
  PricePoint,
  RankingCategory,
  Recipe,
  RecipeIngredient,
  SearchPage,
  VendorOffer,
} from "@/lib/types";
import { optOutOfCache } from "@/server/no-cache";

/**
 * Read-only data access for pages (RSC) and internal API routes.
 *
 * Rules:
 * - Parameterized Drizzle queries only; sort orders come from
 *   whitelisted enums mapped to fixed SQL fragments.
 * - JSONB payloads (compute metadata, cost breakdowns) are validated
 *   with Zod at this boundary — the worker writes them, but the web
 *   tier never trusts their shape blindly.
 * - Functions throw on database errors; callers decide between an
 *   empty-state page (RSC) and a generic 503 (API). A null db means
 *   "not configured" and yields empty results, so the site renders
 *   before ingestion/provisioning.
 */

// --- Freshness ------------------------------------------------------------

const computeMetadataSchema = z
  .object({
    computedAt: z.string().nullable().optional(),
    priceAsOf: z.string().nullable().optional(),
    oldestPriceAt: z.string().nullable().optional(),
    provisional: z.boolean().optional(),
    provisionalReasons: z.array(z.string()).optional(),
  })
  .passthrough();

export async function getFreshness(db: Db | null): Promise<Freshness> {
  if (!db) {
    // No database (e.g. build-time prerender): never cache this.
    await optOutOfCache();
    return {
      status: "unavailable",
      computedAt: null,
      priceAsOf: null,
      oldestPriceAt: null,
      provisional: true,
      provisionalReasons: ["database-unavailable"],
      itemCount: 0,
    };
  }
  const [countRows, stateRows] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(items),
    db
      .select({ value: appState.value })
      .from(appState)
      .where(eq(appState.key, "compute:metadata"))
      .limit(1),
  ]);
  const itemCount = countRows[0]?.count ?? 0;
  const metadata = computeMetadataSchema.safeParse(stateRows[0]?.value);
  const meta = metadata.success ? metadata.data : null;
  if (itemCount === 0) {
    // Empty catalog (pre-ingestion): don't cache the empty state.
    await optOutOfCache();
    return {
      status: "empty",
      computedAt: meta?.computedAt ?? null,
      priceAsOf: meta?.priceAsOf ?? null,
      oldestPriceAt: meta?.oldestPriceAt ?? null,
      provisional: true,
      provisionalReasons: meta?.provisionalReasons ?? ["empty-catalog"],
      itemCount,
    };
  }
  return {
    status: "ok",
    computedAt: meta?.computedAt ?? null,
    priceAsOf: meta?.priceAsOf ?? null,
    oldestPriceAt: meta?.oldestPriceAt ?? null,
    provisional: meta ? (meta.provisional ?? false) : true,
    provisionalReasons: meta
      ? (meta.provisionalReasons ?? [])
      : ["compute-not-run"],
    itemCount,
  };
}

// --- Item search (pg_trgm) --------------------------------------------------

export type SearchSort = "relevance" | "name" | "sell-price" | "buy-price";

export interface SearchParams {
  q: string;
  limit: number;
  offset: number;
  sort: SearchSort;
  tradableOnly?: boolean;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

interface SearchRow extends Record<string, unknown> {
  id: number;
  name: string;
  type: string;
  rarity: string | null;
  level: number;
  icon: string | null;
  tradable: boolean;
  buy_price: number | null;
  sell_price: number | null;
  buy_quantity: number | null;
  sell_quantity: number | null;
}

/**
 * Trigram search over lower(name): substring matches plus similarity
 * matches (typo tolerance), exact/prefix matches first. An empty query
 * is the search page landing: priced tradable items first (then
 * tradable-but-unpriced, then non-tradable), alphabetical within each
 * group, so the first screen has buy/sell prices instead of a wall of
 * account-bound items with empty price columns. Explicit name and
 * price sorts are honored with or without a query. All values are
 * bound parameters.
 */
export async function searchItems(
  db: Db | null,
  params: SearchParams,
): Promise<SearchPage> {
  const { limit, offset } = params;
  if (!db) return { results: [], total: 0, limit, offset };
  const q = params.q.trim().toLowerCase();
  const tradableClause = params.tradableOnly ? sql`and i.tradable` : sql``;
  const matchClause =
    q === ""
      ? sql`true`
      : sql`(lower(i.name) like ${`%${escapeLike(q)}%`} escape '\\'
             or lower(i.name) % ${q})`;
  // Priced-and-tradable tier, used to deprioritize rows whose price
  // columns would be empty without hiding them from search.
  const pricedTier = sql`case
    when i.tradable and (p.buy_price is not null or p.sell_price is not null)
      then 0
    when i.tradable then 1
    else 2
  end`;
  const orderClause =
    params.sort === "sell-price"
      ? sql`p.sell_price desc nulls last, lower(i.name) asc, i.id asc`
      : params.sort === "buy-price"
        ? sql`p.buy_price desc nulls last, lower(i.name) asc, i.id asc`
        : params.sort === "name"
          ? sql`lower(i.name) asc, i.id asc`
          : q === ""
            ? sql`${pricedTier} asc, lower(i.name) asc, i.id asc`
            : sql`(lower(i.name) = ${q}) desc,
                  (lower(i.name) like ${`${escapeLike(q)}%`} escape '\\') desc,
                  similarity(lower(i.name), ${q}) desc,
                  ${pricedTier} asc,
                  lower(i.name) asc, i.id asc`;

  const [rowsResult, countResult] = await Promise.all([
    db.execute<SearchRow>(sql`
      select i.id, i.name, i.type, i.rarity, i.level, i.icon, i.tradable,
             p.buy_price, p.sell_price, p.buy_quantity, p.sell_quantity
      from items i
      left join prices_current p on p.item_id = i.id
      where ${matchClause} ${tradableClause}
      order by ${orderClause}
      limit ${limit} offset ${offset}
    `),
    db.execute<{ total: number }>(sql`
      select count(*)::int as total
      from items i
      where ${matchClause} ${tradableClause}
    `),
  ]);

  return {
    results: rowsResult.rows.map((row): ItemSummary => ({
      id: row.id,
      name: row.name,
      type: row.type,
      rarity: row.rarity,
      level: row.level,
      icon: row.icon,
      tradable: row.tradable,
      buyPrice: row.buy_price,
      sellPrice: row.sell_price,
      buyQuantity: row.buy_quantity,
      sellQuantity: row.sell_quantity,
    })),
    total: countResult.rows[0]?.total ?? 0,
    limit,
    offset,
  };
}

// --- Front-page rankings ----------------------------------------------------

export const RANKING_CATEGORIES: ReadonlyArray<{
  category: string;
  title: string;
  description: string;
  metricKind: MetricKind;
}> = [
  {
    category: "craft-profit",
    title: "Crafting profit",
    description: "What you make crafting it and selling the result, after fees",
    metricKind: "copper",
  },
  {
    category: "craft-roi",
    title: "Crafting ROI",
    description: "Craft profit as a share of what the ingredients cost (ROI)",
    metricKind: "fraction",
  },
  {
    category: "spread-profit",
    title: "Trading-post spread",
    description:
      "Buy with a buy order, relist it, keep the difference after fees",
    metricKind: "copper",
  },
  {
    category: "spread-roi",
    title: "Spread ROI",
    description: "Flip profit as a share of the buy order cost (ROI)",
    metricKind: "fraction",
  },
  {
    category: "delta-up",
    title: "Price rising",
    description: "Sell-price change vs. about a week ago",
    // Worker stores delta metrics as fractions (1 = +100%), like ROI;
    // see materializeFrontPageRankings. The /delta tool DTO is the
    // percent-units exception and does not flow through here.
    metricKind: "fraction",
  },
  {
    category: "delta-down",
    title: "Price falling",
    description: "Sell-price change vs. about a week ago",
    metricKind: "fraction",
  },
  {
    category: "salvage-profit",
    title: "Salvage profit",
    description: "Average salvage returns, minus the item and kit cost",
    metricKind: "copper",
  },
  {
    category: "container-profit",
    title: "Container profit",
    description: "Average contents value, minus what the bag costs",
    metricKind: "copper",
  },
  {
    category: "forge-profit",
    title: "Mystic Forge profit",
    description: "Per batch: what the output sells for, minus ingredient cost",
    metricKind: "copper",
  },
];

export async function getRankings(
  db: Db | null,
  options: { category?: string; limit?: number } = {},
): Promise<RankingCategory[]> {
  const wanted = RANKING_CATEGORIES.filter(
    (entry) => !options.category || entry.category === options.category,
  );
  const limit = options.limit ?? 25;
  if (!db) return wanted.map((entry) => ({ ...entry, rows: [] }));

  const rows = await db
    .select({
      category: frontPageRankings.category,
      rank: frontPageRankings.rank,
      metric: frontPageRankings.metric,
      itemId: items.id,
      name: items.name,
      icon: items.icon,
      rarity: items.rarity,
      buyPrice: pricesCurrent.buyPrice,
      sellPrice: pricesCurrent.sellPrice,
      supply: pricesCurrent.sellQuantity,
      demand: pricesCurrent.buyQuantity,
    })
    .from(frontPageRankings)
    .innerJoin(items, eq(items.id, frontPageRankings.itemId))
    .leftJoin(pricesCurrent, eq(pricesCurrent.itemId, items.id))
    .where(
      inArray(
        frontPageRankings.category,
        wanted.map((entry) => entry.category),
      ),
    )
    .orderBy(asc(frontPageRankings.category), asc(frontPageRankings.rank));

  return wanted.map((entry) => ({
    ...entry,
    rows: rows
      .filter((row) => row.category === entry.category)
      .slice(0, limit)
      .map((row) => ({
        rank: row.rank,
        itemId: row.itemId,
        name: row.name,
        icon: row.icon,
        rarity: row.rarity,
        metric: row.metric,
        buyPrice: row.buyPrice,
        sellPrice: row.sellPrice,
        supply: row.supply,
        demand: row.demand,
      })),
  }));
}

// --- Item detail --------------------------------------------------------------

const rationalJsonSchema = z.object({
  numerator: z.string().regex(/^-?\d+$/),
  denominator: z.string().regex(/^\d+$/),
});

const currencyCostSchema = z.object({
  currencyId: z.string(),
  amount: rationalJsonSchema,
});

const breakdownSchema = z
  .object({
    version: z.literal(1),
    method: z.string(),
    feasible: z.boolean(),
    unitCost: rationalJsonSchema.nullable(),
    craftCost: rationalJsonSchema.nullable(),
    directBuy: rationalJsonSchema.nullable(),
    sellValue: rationalJsonSchema.nullable(),
    profit: rationalJsonSchema.nullable(),
    acquisitionProfit: rationalJsonSchema.nullable(),
    recipeId: z.number().int().optional(),
    forgeRecipeId: z.number().int().optional(),
    vendorName: z.string().optional(),
    reason: z.string().optional(),
    currencyCosts: z.array(currencyCostSchema).default([]),
    ingredients: z
      .array(
        z.object({
          itemId: z.number().int(),
          quantity: rationalJsonSchema,
          method: z.string(),
          totalCost: rationalJsonSchema.nullable(),
          recipeId: z.number().int().optional(),
          forgeRecipeId: z.number().int().optional(),
          vendorName: z.string().optional(),
          currencyCosts: z.array(currencyCostSchema).default([]),
        }),
      )
      .default([]),
    alternatives: z
      .array(
        z.object({
          method: z.string(),
          recipeId: z.number().int().optional(),
          forgeRecipeId: z.number().int().optional(),
          unitCost: rationalJsonSchema.nullable(),
          reason: z.string().optional(),
        }),
      )
      .default([]),
    provisional: z.boolean().default(false),
    provisionalReasons: z.array(z.string()).default([]),
    snapshotAt: z.string().nullable().optional(),
    priceAsOf: z.string().nullable().optional(),
  })
  .passthrough();

type RationalJson = z.infer<typeof rationalJsonSchema>;

function rationalCopper(value: RationalJson | null): number | null {
  if (!value) return null;
  const denominator = BigInt(value.denominator);
  if (denominator === 0n) return null;
  return copperToNumber(
    roundCopper(rational(BigInt(value.numerator), denominator)),
  );
}

function rationalDecimal(value: RationalJson): string {
  const denominator = BigInt(value.denominator);
  if (denominator === 0n) return "0";
  const amount = Number(BigInt(value.numerator)) / Number(denominator);
  return Number.isInteger(amount)
    ? String(amount)
    : amount.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

async function parseBreakdown(
  db: Db,
  raw: unknown,
): Promise<CostBreakdown | null> {
  const parsed = breakdownSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;

  const ingredientIds = [...new Set(data.ingredients.map((i) => i.itemId))];
  const nameRows =
    ingredientIds.length > 0
      ? await db
          .select({
            id: items.id,
            name: items.name,
            icon: items.icon,
            rarity: items.rarity,
          })
          .from(items)
          .where(inArray(items.id, ingredientIds))
      : [];
  const byId = new Map(nameRows.map((row) => [row.id, row]));
  const currencyIds = [
    ...new Set([
      ...data.currencyCosts.map((cost) => cost.currencyId),
      ...data.ingredients.flatMap((ingredient) =>
        ingredient.currencyCosts.map((cost) => cost.currencyId),
      ),
    ]),
  ];
  const currencyRows =
    currencyIds.length > 0
      ? await db
          .select({
            id: currencies.id,
            name: currencies.name,
            icon: currencies.icon,
          })
          .from(currencies)
          .where(inArray(currencies.id, currencyIds))
      : [];
  const currencyById = new Map(currencyRows.map((row) => [row.id, row]));
  const currencyCostDto = (cost: (typeof data.currencyCosts)[number]) => ({
    currencyId: cost.currencyId,
    currencyName: currencyById.get(cost.currencyId)?.name ?? null,
    currencyIcon: currencyById.get(cost.currencyId)?.icon ?? null,
    amount: rationalDecimal(cost.amount),
  });

  return {
    method: data.method,
    feasible: data.feasible,
    unitCostCopper: rationalCopper(data.unitCost),
    craftCostCopper: rationalCopper(data.craftCost),
    directBuyCopper: rationalCopper(data.directBuy),
    sellValueCopper: rationalCopper(data.sellValue),
    profitCopper: rationalCopper(data.profit),
    acquisitionProfitCopper: rationalCopper(data.acquisitionProfit),
    recipeId: data.recipeId ?? null,
    forgeRecipeId: data.forgeRecipeId ?? null,
    vendorName: data.vendorName ?? null,
    reason: data.reason ?? null,
    currencyCosts: data.currencyCosts.map(currencyCostDto),
    ingredients: data.ingredients.map((ingredient) => ({
      itemId: ingredient.itemId,
      name: byId.get(ingredient.itemId)?.name ?? null,
      icon: byId.get(ingredient.itemId)?.icon ?? null,
      rarity: byId.get(ingredient.itemId)?.rarity ?? null,
      quantity: Number(rationalDecimal(ingredient.quantity)),
      method: ingredient.method,
      totalCostCopper: rationalCopper(ingredient.totalCost),
      recipeId: ingredient.recipeId ?? null,
      forgeRecipeId: ingredient.forgeRecipeId ?? null,
      vendorName: ingredient.vendorName ?? null,
      currencyCosts: ingredient.currencyCosts.map(currencyCostDto),
    })),
    alternatives: data.alternatives.map((alternative) => ({
      method: alternative.method,
      recipeId: alternative.recipeId ?? null,
      forgeRecipeId: alternative.forgeRecipeId ?? null,
      unitCostCopper: rationalCopper(alternative.unitCost),
      reason: alternative.reason ?? null,
    })),
    provisional: data.provisional,
    provisionalReasons: data.provisionalReasons,
    snapshotAt: data.snapshotAt ?? null,
    priceAsOf: data.priceAsOf ?? null,
  };
}

/**
 * Price-history tier selection (retention: hourly 7d, daily 1y, weekly
 * after). Falls back to whatever tier exists so a young database still
 * charts something.
 */
export function selectHistory(
  points: PricePoint[],
  range: HistoryRange,
  now = new Date(),
): PricePoint[] {
  if (points.length === 0) return points;
  const cutoffDays =
    range === "7d" ? 7 : range === "30d" ? 30 : range === "90d" ? 90 : null;
  const cutoff =
    range === "1y"
      ? now.getTime() - 366 * 24 * 60 * 60 * 1000
      : cutoffDays !== null
        ? now.getTime() - cutoffDays * 24 * 60 * 60 * 1000
        : null;
  const within = (point: PricePoint) =>
    cutoff === null || new Date(point.t).getTime() >= cutoff;

  const preferred: PricePoint["resolution"][] =
    range === "7d"
      ? ["hourly", "daily", "weekly"]
      : range === "all"
        ? ["weekly", "daily"]
        : ["daily", "weekly", "hourly"];
  for (const resolution of preferred) {
    const selected = points.filter(
      (point) => point.resolution === resolution && within(point),
    );
    if (selected.length > 0) {
      if (range === "all") {
        // Weekly buckets predate daily retention; merge both tiers.
        const merged = points.filter((point) => point.resolution !== "hourly");
        return merged.sort((a, b) => a.t.localeCompare(b.t));
      }
      return selected.sort((a, b) => a.t.localeCompare(b.t));
    }
  }
  return points.filter(within).sort((a, b) => a.t.localeCompare(b.t));
}

export async function getItemDetail(
  db: Db | null,
  itemId: number,
  range: HistoryRange = "all",
): Promise<ItemDetail | null> {
  if (!db) return null;
  const itemRows = await db
    .select()
    .from(items)
    .where(eq(items.id, itemId))
    .limit(1);
  const item = itemRows[0];
  if (!item) return null;

  const [priceRows, computedRows, historyRows] = await Promise.all([
    db
      .select()
      .from(pricesCurrent)
      .where(eq(pricesCurrent.itemId, itemId))
      .limit(1),
    db
      .select()
      .from(computedCosts)
      .where(eq(computedCosts.itemId, itemId))
      .limit(1),
    db
      .select()
      .from(priceHistory)
      .where(eq(priceHistory.itemId, itemId))
      .orderBy(asc(priceHistory.bucketStart))
      .limit(2000),
  ]);

  const price = priceRows[0];
  const computed = computedRows[0];
  const allPoints: PricePoint[] = historyRows
    .filter(
      (row): row is typeof row & { resolution: PricePoint["resolution"] } =>
        row.resolution === "hourly" ||
        row.resolution === "daily" ||
        row.resolution === "weekly",
    )
    .map((row) => ({
      t: row.bucketStart.toISOString(),
      resolution: row.resolution,
      buyPrice: row.buyPrice,
      sellPrice: row.sellPrice,
      buyQuantity: row.buyQuantity,
      sellQuantity: row.sellQuantity,
    }));

  return {
    id: item.id,
    name: item.name,
    type: item.type,
    rarity: item.rarity,
    level: item.level,
    vendorValue: item.vendorValue,
    icon: item.icon,
    chatLink: item.chatLink,
    flags: item.flags,
    tradable: item.tradable,
    price: price
      ? {
          buyPrice: price.buyPrice,
          buyQuantity: price.buyQuantity,
          sellPrice: price.sellPrice,
          sellQuantity: price.sellQuantity,
          updatedAt: price.updatedAt.toISOString(),
        }
      : null,
    computed: computed
      ? {
          method: computed.method,
          recipeId: computed.recipeId,
          costToCraft: computed.costToCraft,
          directBuy: computed.directBuy,
          sellValue: computed.sellValue,
          profit: computed.profit,
          computedAt: computed.computedAt.toISOString(),
          breakdown: await parseBreakdown(db, computed.breakdown),
        }
      : null,
    history: selectHistory(allPoints, range),
  };
}

// --- Recipes ------------------------------------------------------------------

export async function loadRecipes(
  db: Db,
  recipeIds: number[],
): Promise<Recipe[]> {
  if (recipeIds.length === 0) return [];
  const [recipeRows, ingredientRows] = await Promise.all([
    db.select().from(recipes).where(inArray(recipes.id, recipeIds)),
    db
      .select()
      .from(recipeIngredients)
      .where(inArray(recipeIngredients.recipeId, recipeIds))
      .orderBy(
        asc(recipeIngredients.recipeId),
        asc(recipeIngredients.position),
      ),
  ]);

  const itemIds = new Set<number>();
  const currencyIds = new Set<string>();
  for (const row of recipeRows) itemIds.add(row.outputItemId);
  for (const row of ingredientRows) {
    if (row.itemId !== null) itemIds.add(row.itemId);
    if (row.currencyId !== null) currencyIds.add(row.currencyId);
  }
  const [itemRows, currencyRows] = await Promise.all([
    itemIds.size > 0
      ? db
          .select({
            id: items.id,
            name: items.name,
            icon: items.icon,
            rarity: items.rarity,
          })
          .from(items)
          .where(inArray(items.id, [...itemIds]))
      : Promise.resolve([]),
    currencyIds.size > 0
      ? db
          .select({
            id: currencies.id,
            name: currencies.name,
            icon: currencies.icon,
          })
          .from(currencies)
          .where(inArray(currencies.id, [...currencyIds]))
      : Promise.resolve([]),
  ]);
  const itemById = new Map(itemRows.map((row) => [row.id, row]));
  const currencyById = new Map(currencyRows.map((row) => [row.id, row]));

  const ingredientsByRecipe = new Map<number, RecipeIngredient[]>();
  for (const row of ingredientRows) {
    const list = ingredientsByRecipe.get(row.recipeId) ?? [];
    list.push({
      itemId: row.itemId,
      itemName:
        row.itemId !== null ? (itemById.get(row.itemId)?.name ?? null) : null,
      itemIcon:
        row.itemId !== null ? (itemById.get(row.itemId)?.icon ?? null) : null,
      itemRarity:
        row.itemId !== null ? (itemById.get(row.itemId)?.rarity ?? null) : null,
      currencyId: row.currencyId,
      currencyName:
        row.currencyId !== null
          ? (currencyById.get(row.currencyId)?.name ?? null)
          : null,
      currencyIcon:
        row.currencyId !== null
          ? (currencyById.get(row.currencyId)?.icon ?? null)
          : null,
      count: row.count,
    });
    ingredientsByRecipe.set(row.recipeId, list);
  }

  const byId = new Map<number, Recipe>(
    recipeRows.map((row) => [
      row.id,
      {
        id: row.id,
        type: row.type,
        outputItemId: row.outputItemId,
        outputName: itemById.get(row.outputItemId)?.name ?? null,
        outputIcon: itemById.get(row.outputItemId)?.icon ?? null,
        outputRarity: itemById.get(row.outputItemId)?.rarity ?? null,
        outputCount: row.outputCount,
        minRating: row.minRating,
        disciplines: row.disciplines,
        flags: row.flags,
        ingredients: ingredientsByRecipe.get(row.id) ?? [],
      },
    ]),
  );
  return recipeIds
    .map((id) => byId.get(id))
    .filter((recipe): recipe is Recipe => recipe !== undefined);
}

export async function getItemRecipes(
  db: Db | null,
  itemId: number,
  usedInLimit = 25,
): Promise<ItemRecipes> {
  if (!db) return { producing: [], usedIn: [], usedInTotal: 0 };
  const [producingRows, usedInRows, usedInCount] = await Promise.all([
    db
      .select({ id: recipes.id })
      .from(recipes)
      .where(eq(recipes.outputItemId, itemId))
      .orderBy(asc(recipes.id)),
    db
      .selectDistinct({ id: recipeIngredients.recipeId })
      .from(recipeIngredients)
      .where(eq(recipeIngredients.itemId, itemId))
      .orderBy(asc(recipeIngredients.recipeId))
      .limit(usedInLimit),
    db
      .select({
        count: sql<number>`count(distinct ${recipeIngredients.recipeId})::int`,
      })
      .from(recipeIngredients)
      .where(eq(recipeIngredients.itemId, itemId)),
  ]);
  const [producing, usedIn] = await Promise.all([
    loadRecipes(
      db,
      producingRows.map((row) => row.id),
    ),
    loadRecipes(
      db,
      usedInRows.map((row) => row.id),
    ),
  ]);
  return { producing, usedIn, usedInTotal: usedInCount[0]?.count ?? 0 };
}

// --- Wiki-sourced offers (GFDL attribution at render) -------------------------

export async function getVendorOffers(
  db: Db | null,
  itemId: number,
): Promise<VendorOffer[]> {
  if (!db) return [];
  const rows = await db
    .select({
      id: vendorOffers.id,
      vendorName: vendorOffers.vendorName,
      currencyId: vendorOffers.currencyId,
      currencyName: currencies.name,
      currencyIcon: currencies.icon,
      costAmount: vendorOffers.costAmount,
      quantity: vendorOffers.quantity,
      source: vendorOffers.source,
    })
    .from(vendorOffers)
    .leftJoin(currencies, eq(currencies.id, vendorOffers.currencyId))
    .where(eq(vendorOffers.itemId, itemId))
    .orderBy(asc(vendorOffers.costAmount))
    .limit(50);
  return rows;
}

/**
 * Acquisition sources already in the catalog: containers that can
 * drop this item (`container_contents`, gw2treasures/wiki) and items
 * it salvages from (`salvage_entries`). Gathering nodes, enemy drops,
 * and reward tracks are not structured wiki data we sync, so they
 * are absent here rather than guessed.
 */
export async function getItemAcquisition(
  db: Db | null,
  itemId: number,
): Promise<ItemAcquisition> {
  if (!db) return { containedIn: [], salvagedFrom: [] };
  const [containerRows, salvageRows] = await Promise.all([
    db
      .select()
      .from(containerContents)
      .where(eq(containerContents.dropItemId, itemId))
      .orderBy(asc(containerContents.containerItemId))
      .limit(50),
    db
      .select()
      .from(salvageEntries)
      .where(eq(salvageEntries.resultItemId, itemId))
      .orderBy(asc(salvageEntries.id))
      .limit(50),
  ]);
  const sourceIds = [
    ...new Set([
      ...containerRows.map((row) => row.containerItemId),
      ...salvageRows.flatMap((row) =>
        row.itemId !== null ? [row.itemId] : [],
      ),
    ]),
  ];
  const itemRows =
    sourceIds.length === 0
      ? []
      : await db
          .select({
            id: items.id,
            name: items.name,
            icon: items.icon,
            rarity: items.rarity,
          })
          .from(items)
          .where(inArray(items.id, sourceIds));
  const byId = new Map(itemRows.map((row) => [row.id, row]));
  const ref = (id: number) => {
    const item = byId.get(id);
    return {
      itemId: id,
      name: item?.name ?? `Item ${id}`,
      icon: item?.icon ?? null,
      rarity: item?.rarity ?? null,
    };
  };
  return {
    containedIn: containerRows.map((row) => ({
      ...ref(row.containerItemId),
      chance: row.chance,
      quantityMin: row.quantityMin,
      quantityMax: row.quantityMax,
      averageCount: null,
      source: row.source,
    })),
    salvagedFrom: salvageRows.flatMap((row) =>
      row.itemId === null
        ? []
        : [
            {
              ...ref(row.itemId),
              chance: null,
              quantityMin: null,
              quantityMax: null,
              averageCount: row.averageCount,
              source: row.source,
            },
          ],
    ),
  };
}

export async function getForgeRecipes(
  db: Db | null,
  itemId: number,
): Promise<ForgeRecipe[]> {
  if (!db) return [];
  const recipeRows = await db
    .select()
    .from(forgeRecipes)
    .where(eq(forgeRecipes.outputItemId, itemId))
    .orderBy(asc(forgeRecipes.id))
    .limit(25);
  if (recipeRows.length === 0) return [];
  const ingredientRows = await db
    .select()
    .from(forgeIngredients)
    .where(
      inArray(
        forgeIngredients.forgeRecipeId,
        recipeRows.map((row) => row.id),
      ),
    )
    .orderBy(
      asc(forgeIngredients.forgeRecipeId),
      asc(forgeIngredients.position),
    );

  const itemIds = new Set<number>();
  const currencyIds = new Set<string>();
  for (const row of ingredientRows) {
    if (row.itemId !== null) itemIds.add(row.itemId);
    if (row.currencyId !== null) currencyIds.add(row.currencyId);
  }
  const [itemRows, currencyRows] = await Promise.all([
    itemIds.size > 0
      ? db
          .select({
            id: items.id,
            name: items.name,
            icon: items.icon,
            rarity: items.rarity,
          })
          .from(items)
          .where(inArray(items.id, [...itemIds]))
      : Promise.resolve([]),
    currencyIds.size > 0
      ? db
          .select({
            id: currencies.id,
            name: currencies.name,
            icon: currencies.icon,
          })
          .from(currencies)
          .where(inArray(currencies.id, [...currencyIds]))
      : Promise.resolve([]),
  ]);
  const itemById = new Map(itemRows.map((row) => [row.id, row]));
  const currencyById = new Map(currencyRows.map((row) => [row.id, row]));

  return recipeRows.map((recipe) => ({
    id: recipe.id,
    outputCount: recipe.outputCount,
    source: recipe.source,
    notes: recipe.notes,
    ingredients: ingredientRows
      .filter((row) => row.forgeRecipeId === recipe.id)
      .map((row) => ({
        itemId: row.itemId,
        itemName:
          row.itemId !== null ? (itemById.get(row.itemId)?.name ?? null) : null,
        itemIcon:
          row.itemId !== null ? (itemById.get(row.itemId)?.icon ?? null) : null,
        itemRarity:
          row.itemId !== null
            ? (itemById.get(row.itemId)?.rarity ?? null)
            : null,
        currencyId: row.currencyId,
        currencyName:
          row.currencyId !== null
            ? (currencyById.get(row.currencyId)?.name ?? null)
            : null,
        currencyIcon:
          row.currencyId !== null
            ? (currencyById.get(row.currencyId)?.icon ?? null)
            : null,
        count: row.count,
      })),
  }));
}

// --- Health -------------------------------------------------------------------

/**
 * Scheduled worker jobs and their staleness thresholds (seconds since
 * last success). Mirrors apps/worker/src/scheduler.ts schedules with
 * headroom for slow runs and a missed cycle or two. Manual-only compute scopes
 * (compute-costs/-salvage/-front-page) are excluded: compute-all is
 * the scheduled materialization that matters.
 */
export const JOB_STALENESS: readonly {
  name: string;
  staleAfterSeconds: number;
}[] = [
  // Every minute, full cycle ~10 min: 30 min = ~3 missed cycles.
  { name: "sync-prices", staleAfterSeconds: 30 * 60 },
  // Triggered per price cycle + hourly safety.
  { name: "compute-all", staleAfterSeconds: 45 * 60 },
  // Hourly schedules: 3 missed runs.
  { name: "sync-build", staleAfterSeconds: 3 * 3600 },
  { name: "sync-exchange", staleAfterSeconds: 3 * 3600 },
  // Daily safety schedules: a day plus slack.
  { name: "sync-items", staleAfterSeconds: 36 * 3600 },
  { name: "sync-recipes", staleAfterSeconds: 36 * 3600 },
  { name: "sync-currencies", staleAfterSeconds: 36 * 3600 },
  { name: "downsample-history", staleAfterSeconds: 36 * 3600 },
  // Weekly schedule: 10 days.
  { name: "sync-wiki", staleAfterSeconds: 10 * 24 * 3600 },
];

export interface JobHealth {
  name: string;
  lastSuccessAt: string | null;
  ageSeconds: number | null;
  staleAfterSeconds: number;
  /** True when never succeeded or older than the threshold. */
  stale: boolean;
}

export interface Health {
  status: "ok" | "empty" | "unavailable";
  database: "connected" | "not-configured" | "error";
  /** Image build identifier (GIT_SHA at build time), or "unknown". */
  build: string;
  freshness: Freshness;
  counts: { items: number; prices: number; computedCosts: number };
  /** Per-job last success + staleness (the show_update_times successor). */
  jobs: JobHealth[];
  staleJobs: string[];
  /** Any scheduled job stale. Status stays "ok"; see ?strict=1. */
  degraded: boolean;
  databaseSizeBytes: number | null;
}

function jobHealth(
  lastSuccessByJob: ReadonlyMap<string, string>,
  now: Date,
): JobHealth[] {
  return JOB_STALENESS.map(({ name, staleAfterSeconds }) => {
    const lastSuccessAt = lastSuccessByJob.get(name) ?? null;
    const parsed = lastSuccessAt ? Date.parse(lastSuccessAt) : Number.NaN;
    const ageSeconds = Number.isNaN(parsed)
      ? null
      : Math.max(0, Math.floor((now.getTime() - parsed) / 1000));
    return {
      name,
      lastSuccessAt: ageSeconds === null ? null : lastSuccessAt,
      ageSeconds,
      staleAfterSeconds,
      stale: ageSeconds === null || ageSeconds > staleAfterSeconds,
    };
  });
}

export async function getHealth(
  db: Db | null,
  now: Date = new Date(),
): Promise<Health> {
  const build = process.env.GW2_BUILD_ID ?? "unknown";
  if (!db) {
    const jobs = jobHealth(new Map(), now);
    return {
      status: "unavailable",
      database: "not-configured",
      build,
      freshness: await getFreshness(null),
      counts: { items: 0, prices: 0, computedCosts: 0 },
      jobs,
      staleJobs: jobs.map((job) => job.name),
      degraded: true,
      databaseSizeBytes: null,
    };
  }
  const jobKeys = JOB_STALENESS.map((job) => `job:${job.name}:last_success_at`);
  const [freshness, priceCount, computedCount, jobRows, sizeBytes] =
    await Promise.all([
      getFreshness(db),
      db.select({ count: sql<number>`count(*)::int` }).from(pricesCurrent),
      db.select({ count: sql<number>`count(*)::int` }).from(computedCosts),
      db
        .select({ key: appState.key, value: appState.value })
        .from(appState)
        .where(inArray(appState.key, jobKeys)),
      // Best-effort: size is observability garnish, never a reason to
      // fail the health check itself.
      db
        .execute<{ size: number }>(
          sql`select pg_database_size(current_database())::double precision as size`,
        )
        .then((result) => result.rows[0]?.size ?? null)
        .catch(() => null),
    ]);
  const lastSuccessByJob = new Map<string, string>();
  for (const row of jobRows) {
    const name = row.key.slice("job:".length, -":last_success_at".length);
    if (typeof row.value === "string") lastSuccessByJob.set(name, row.value);
  }
  const jobs = jobHealth(lastSuccessByJob, now);
  const staleJobs = jobs.filter((job) => job.stale).map((job) => job.name);
  return {
    status: freshness.status === "empty" ? "empty" : "ok",
    database: "connected",
    build,
    freshness,
    counts: {
      items: freshness.itemCount,
      prices: priceCount[0]?.count ?? 0,
      computedCosts: computedCount[0]?.count ?? 0,
    },
    jobs,
    staleJobs,
    degraded: staleJobs.length > 0,
    databaseSizeBytes: sizeBytes,
  };
}

/** Latest price/compute timestamps for the shell's data-as-of line. */
export async function getLatestPriceAt(db: Db | null): Promise<string | null> {
  if (!db) return null;
  const rows = await db
    .select({ updatedAt: pricesCurrent.updatedAt })
    .from(pricesCurrent)
    .orderBy(desc(pricesCurrent.updatedAt))
    .limit(1);
  return rows[0]?.updatedAt.toISOString() ?? null;
}
