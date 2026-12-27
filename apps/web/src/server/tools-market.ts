import type { Db } from "@gw2-tools/db";
import { sql } from "drizzle-orm";

import type {
  CraftEverythingData,
  DeltaHistorySummary,
  DeltaPage,
  DeltaRow,
  DeltaWindow,
  DisciplineOverview,
  LevelingBandRow,
  RecipeRow,
  SpreadRow,
  ToolPage,
} from "@/lib/tool-types";
import { loadRecipes } from "@/server/queries";

/**
 * Market tool tables (recipes / spread / delta / craft-everything).
 *
 * These read materialized worker output (`computed_costs`) and current
 * prices/history; the SQL below only derives presentation metrics
 * (TP fees, ROI, percent change) from those stored values, mirroring
 * core formulas exactly:
 * - buy cost = highest buy + 1c (floor 2c), list = lowest sell - 1c
 *   (floor 1c) — core priceToBuy/priceToSell;
 * - net proceeds = list - ceil(5%) - ceil(10%) — core netProceeds;
 * - delta combo = score from core delta().
 * Sort orders are whitelisted enums mapped to fixed SQL fragments;
 * every value is a bound parameter. Money columns are cast to float8
 * (exact for copper magnitudes) because raw int8 would otherwise
 * arrive as strings from node-postgres.
 */

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function nameMatch(q: string) {
  if (!q) return sql`true`;
  const needle = q.trim().toLowerCase();
  return sql`(lower(i.name) like ${`%${escapeLike(needle)}%`} escape '\\'
              or lower(i.name) % ${needle})`;
}

const round = (value: number | null): number | null =>
  value === null ? null : Math.round(value);

// --- Recipes ------------------------------------------------------------------

export type RecipeSort = "profit" | "roi" | "rating" | "name" | "cost";

export interface RecipeParams {
  q: string;
  discipline?: string;
  minRating?: number;
  maxRating?: number;
  profitableOnly?: boolean;
  cheapestOnly?: boolean;
  minSupply?: number;
  minDemand?: number;
  sort: RecipeSort;
  limit: number;
  offset: number;
}

interface RecipeSqlRow extends Record<string, unknown> {
  recipe_id: number;
  type: string;
  output_item_id: number;
  output_count: number;
  min_rating: number;
  disciplines: string[];
  flags: string[];
  output_name: string;
  output_icon: string | null;
  output_rarity: string | null;
  cost_to_craft: number | null;
  sell_value: number | null;
  profit: number | null;
  cheapest_recipe_id: number | null;
  sell_quantity: number | null;
  buy_quantity: number | null;
}

export async function listRecipes(
  db: Db | null,
  params: RecipeParams,
): Promise<ToolPage<RecipeRow>> {
  const { limit, offset } = params;
  if (!db) return { rows: [], total: 0, limit, offset, datasetEmpty: true };
  const clauses = [nameMatch(params.q)];
  if (params.discipline) {
    clauses.push(
      sql`r.disciplines @> ${JSON.stringify([params.discipline])}::jsonb`,
    );
  }
  if (params.minRating !== undefined) {
    clauses.push(sql`r.min_rating >= ${params.minRating}`);
  }
  if (params.maxRating !== undefined) {
    clauses.push(sql`r.min_rating <= ${params.maxRating}`);
  }
  if (params.profitableOnly) clauses.push(sql`c.profit > 0`);
  if (params.minSupply !== undefined) {
    clauses.push(sql`coalesce(p.sell_quantity, 0) >= ${params.minSupply}`);
  }
  if (params.minDemand !== undefined) {
    clauses.push(sql`coalesce(p.buy_quantity, 0) >= ${params.minDemand}`);
  }
  if (params.cheapestOnly) clauses.push(sql`c.recipe_id = r.id`);
  const where = sql.join(clauses, sql` and `);
  const order =
    params.sort === "roi"
      ? sql`(c.profit::float8 / nullif(c.cost_to_craft, 0)) desc nulls last, r.id asc`
      : params.sort === "rating"
        ? sql`r.min_rating asc, lower(i.name) asc, r.id asc`
        : params.sort === "name"
          ? sql`lower(i.name) asc, r.id asc`
          : params.sort === "cost"
            ? sql`c.cost_to_craft asc nulls last, r.id asc`
            : sql`c.profit desc nulls last, r.id asc`;

  const [rowsResult, countResult, datasetResult] = await Promise.all([
    db.execute<RecipeSqlRow>(sql`
      select r.id as recipe_id, r.type, r.output_item_id, r.output_count,
             r.min_rating, r.disciplines, r.flags,
             i.name as output_name, i.icon as output_icon,
             i.rarity as output_rarity,
             c.cost_to_craft::float8 as cost_to_craft,
             c.sell_value::float8 as sell_value,
             c.profit::float8 as profit,
             c.recipe_id as cheapest_recipe_id,
             p.sell_quantity::float8 as sell_quantity,
             p.buy_quantity::float8 as buy_quantity
      from recipes r
      join items i on i.id = r.output_item_id
      left join computed_costs c on c.item_id = i.id
      left join prices_current p on p.item_id = i.id
      where ${where}
      order by ${order}
      limit ${limit} offset ${offset}
    `),
    db.execute<{ total: number }>(sql`
      select count(*)::int as total
      from recipes r
      join items i on i.id = r.output_item_id
      left join computed_costs c on c.item_id = i.id
      left join prices_current p on p.item_id = i.id
      where ${where}
    `),
    // Unfiltered dataset size, so an empty page can tell "no recipes
    // loaded" apart from "filters (or the cheapest-route default,
    // before compute runs) matched nothing".
    db.execute<{ total: number }>(sql`
      select count(*)::int as total
      from recipes r
      join items i on i.id = r.output_item_id
    `),
  ]);

  const withIngredients = await loadRecipes(
    db,
    rowsResult.rows.map((row) => row.recipe_id),
  );
  const ingredientsById = new Map(
    withIngredients.map((recipe) => [recipe.id, recipe.ingredients]),
  );

  return {
    rows: rowsResult.rows.map((row): RecipeRow => {
      const costToCraft = round(row.cost_to_craft);
      const profit = round(row.profit);
      return {
        recipeId: row.recipe_id,
        type: row.type,
        outputItemId: row.output_item_id,
        outputName: row.output_name,
        outputIcon: row.output_icon,
        outputRarity: row.output_rarity,
        outputCount: row.output_count,
        minRating: row.min_rating,
        disciplines: row.disciplines ?? [],
        flags: row.flags ?? [],
        ingredients: ingredientsById.get(row.recipe_id) ?? [],
        costToCraft,
        sellValue: round(row.sell_value),
        profit,
        roi:
          profit !== null && costToCraft !== null && costToCraft > 0
            ? profit / costToCraft
            : null,
        supply: round(row.sell_quantity),
        demand: round(row.buy_quantity),
        isCheapestRoute: row.cheapest_recipe_id === row.recipe_id,
      };
    }),
    total: countResult.rows[0]?.total ?? 0,
    limit,
    offset,
    datasetEmpty: (datasetResult.rows[0]?.total ?? 0) === 0,
  };
}

// --- Spread -------------------------------------------------------------------

export type SpreadSort = "profit" | "roi" | "name" | "buy-price" | "sell-price";

export interface SpreadParams {
  q: string;
  profitableOnly?: boolean;
  minProfit?: number;
  /** Minimum ROI as a fraction (0.1 = 10%). */
  minRoi?: number;
  /** Minimum demand (units in buy orders). */
  minDemand?: number;
  /** Minimum supply (units listed for sale). */
  minSupply?: number;
  sort: SpreadSort;
  limit: number;
  offset: number;
}

interface SpreadSqlRow extends Record<string, unknown> {
  item_id: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  buy_price: number;
  buy_quantity: number | null;
  sell_price: number;
  sell_quantity: number | null;
  buy_cost: number;
  list_price: number;
  net_proceeds: number;
  profit: number;
  roi: number;
  relist_fee: number;
}

export async function listSpread(
  db: Db | null,
  params: SpreadParams,
): Promise<ToolPage<SpreadRow>> {
  const { limit, offset } = params;
  if (!db) return { rows: [], total: 0, limit, offset, datasetEmpty: true };
  const clauses = [nameMatch(params.q)];
  if (params.profitableOnly) clauses.push(sql`s.profit > 0`);
  if (params.minProfit !== undefined) {
    clauses.push(sql`s.profit >= ${params.minProfit}`);
  }
  if (params.minRoi !== undefined) clauses.push(sql`s.roi >= ${params.minRoi}`);
  if (params.minDemand !== undefined) {
    clauses.push(sql`coalesce(s.buy_quantity, 0) >= ${params.minDemand}`);
  }
  if (params.minSupply !== undefined) {
    clauses.push(sql`coalesce(s.sell_quantity, 0) >= ${params.minSupply}`);
  }
  const where = sql.join(clauses, sql` and `);
  const order =
    params.sort === "roi"
      ? sql`s.roi desc, s.item_id asc`
      : params.sort === "name"
        ? sql`lower(s.name) asc, s.item_id asc`
        : params.sort === "buy-price"
          ? sql`s.buy_price desc, s.item_id asc`
          : params.sort === "sell-price"
            ? sql`s.sell_price desc, s.item_id asc`
            : sql`s.profit desc, s.item_id asc`;

  // Fee math mirrors core netProceeds: ceil(5%) + ceil(10%) of list.
  const base = sql`
    with spread as (
      select i.id as item_id, i.name, i.icon, i.rarity,
             p.buy_price, p.buy_quantity, p.sell_price, p.sell_quantity,
             greatest(p.buy_price + 1, 2) as buy_cost,
             greatest(p.sell_price - 1, 1) as list_price
      from items i
      join prices_current p on p.item_id = i.id
      where i.tradable and p.buy_price > 0 and p.sell_price > 0
    ), derived as (
      select *,
             list_price - ((list_price * 5 + 99) / 100)
                        - ((list_price * 10 + 99) / 100) as net_proceeds,
             (list_price * 5 + 99) / 100 as relist_fee
      from spread
    ), s as (
      select *, net_proceeds - buy_cost as profit,
             (net_proceeds - buy_cost)::float8 / buy_cost as roi
      from derived
    )
  `;
  const [rowsResult, countResult, datasetResult] = await Promise.all([
    db.execute<SpreadSqlRow>(sql`
      ${base}
      select s.item_id, s.name, s.icon, s.rarity,
             s.buy_price::float8 as buy_price,
             s.buy_quantity::float8 as buy_quantity,
             s.sell_price::float8 as sell_price,
             s.sell_quantity::float8 as sell_quantity,
             s.buy_cost::float8 as buy_cost,
             s.list_price::float8 as list_price,
             s.net_proceeds::float8 as net_proceeds,
             s.profit::float8 as profit, s.roi,
             s.relist_fee::float8 as relist_fee
      from s
      join items i on i.id = s.item_id
      where ${where}
      order by ${order}
      limit ${limit} offset ${offset}
    `),
    db.execute<{ total: number }>(sql`
      ${base}
      select count(*)::int as total
      from s
      join items i on i.id = s.item_id
      where ${where}
    `),
    // Priced tradable items before filters: distinguishes "no prices
    // yet" from "nothing profitable under these filters".
    db.execute<{ total: number }>(sql`
      ${base}
      select count(*)::int as total from s
    `),
  ]);

  return {
    rows: rowsResult.rows.map((row): SpreadRow => {
      const profit = Math.round(row.profit);
      const relistFee = Math.round(row.relist_fee);
      return {
        itemId: row.item_id,
        name: row.name,
        icon: row.icon,
        rarity: row.rarity,
        buyPrice: Math.round(row.buy_price),
        buyQuantity: round(row.buy_quantity),
        sellPrice: Math.round(row.sell_price),
        sellQuantity: round(row.sell_quantity),
        buyCost: Math.round(row.buy_cost),
        listPrice: Math.round(row.list_price),
        netProceeds: Math.round(row.net_proceeds),
        profit,
        roi: row.roi,
        relistFee,
        relistsAffordable:
          relistFee > 0 && profit > 0 ? Math.floor(profit / relistFee) : 0,
      };
    }),
    total: countResult.rows[0]?.total ?? 0,
    limit,
    offset,
    datasetEmpty: (datasetResult.rows[0]?.total ?? 0) === 0,
  };
}

// --- Delta --------------------------------------------------------------------

export type DeltaSort =
  "percent-desc" | "percent-asc" | "abs-desc" | "combo" | "name";
export type DeltaDirection = "all" | "up" | "down";

export interface DeltaParams {
  q: string;
  window: DeltaWindow;
  direction: DeltaDirection;
  /** Minimum absolute percent change (25 means 25%). */
  minPercent?: number;
  minReferencePrice?: number;
  minSellQuantity?: number;
  minBuyQuantity?: number;
  sort: DeltaSort;
  limit: number;
  offset: number;
  /** Injectable clock for tests. */
  now?: Date;
}

interface DeltaSqlRow extends Record<string, unknown> {
  item_id: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  current_sell_price: number;
  sell_quantity: number | null;
  buy_quantity: number | null;
  reference_sell_price: number;
  reference_at: string | Date;
  absolute: number;
  percent: number;
  combo: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Why a delta page is empty, so the UI can say the true reason instead
 * of a bare table or a generic "no matches":
 * - no-history: no price buckets recorded at all yet;
 * - history-too-young: buckets exist but the oldest is under an hour
 *   old, so there is nothing meaningful to compare against yet;
 * - no-current-prices: history exists but nothing is currently priced;
 * - no-match: data exists, the filters excluded everything.
 */
export type DeltaEmptyReason =
  "no-history" | "history-too-young" | "no-current-prices" | "no-match";

export function deltaEmptyReason(
  history: DeltaHistorySummary,
  now: Date = new Date(),
): DeltaEmptyReason {
  if (history.oldestBucketAt === null) return "no-history";
  if (now.getTime() - new Date(history.oldestBucketAt).getTime() < HOUR_MS) {
    return "history-too-young";
  }
  if (history.pricedItemCount === 0) return "no-current-prices";
  return "no-match";
}

interface DeltaSummarySqlRow extends Record<string, unknown> {
  oldest_bucket_at: string | Date | null;
  newest_bucket_at: string | Date | null;
  priced_item_count: number;
  preferred_reference_exists: boolean;
}

export async function listDelta(
  db: Db | null,
  params: DeltaParams,
): Promise<DeltaPage> {
  const { limit, offset } = params;
  const emptyHistory: DeltaHistorySummary = {
    oldestBucketAt: null,
    newestBucketAt: null,
    pricedItemCount: 0,
  };
  if (!db) {
    return {
      rows: [],
      total: 0,
      limit,
      offset,
      datasetEmpty: true,
      history: emptyHistory,
      fallbackReference: false,
    };
  }
  const now = params.now ?? new Date();
  const windowDays =
    params.window === "1d" ? 1 : params.window === "7d" ? 7 : 30;
  const resolution = params.window === "1d" ? "hourly" : "daily";
  // Preferred reference: latest bucket at/before (now - window),
  // looking back one more window so sparse history still yields a
  // reference. Same convention as the worker's 7-day front-page delta.
  const target = new Date(now.getTime() - windowDays * DAY_MS);
  const windowStart = new Date(target.getTime() - windowDays * DAY_MS);
  // A comparison needs a bucket at least this old to mean anything.
  const fallbackCutoff = new Date(now.getTime() - HOUR_MS);

  const summaryResult = await db.execute<DeltaSummarySqlRow>(sql`
    select
      (select min(bucket_start) from price_history
        where sell_price is not null and sell_price > 0)
        as oldest_bucket_at,
      (select max(bucket_start) from price_history
        where sell_price is not null and sell_price > 0)
        as newest_bucket_at,
      (select count(*)::int from items i
        join prices_current p on p.item_id = i.id
        where i.tradable and p.sell_price > 0) as priced_item_count,
      exists (
        select 1 from price_history
        where resolution = ${resolution}
          and sell_price is not null and sell_price > 0
          and bucket_start <= ${target.toISOString()}::timestamptz
          and bucket_start >= ${windowStart.toISOString()}::timestamptz
      ) as preferred_reference_exists
  `);
  const summaryRow = summaryResult.rows[0];
  const history: DeltaHistorySummary = {
    oldestBucketAt: summaryRow?.oldest_bucket_at
      ? new Date(summaryRow.oldest_bucket_at).toISOString()
      : null,
    newestBucketAt: summaryRow?.newest_bucket_at
      ? new Date(summaryRow.newest_bucket_at).toISOString()
      : null,
    pricedItemCount: summaryRow?.priced_item_count ?? 0,
  };
  const oldestBucketAt = history.oldestBucketAt
    ? new Date(history.oldestBucketAt)
    : null;
  // Daily buckets only appear once hourly buckets age past a week, so
  // a young database has no bucket at the 7d/30d window at all and the
  // old query returned zero rows for its first week-plus. When no
  // preferred reference exists, compare against the oldest bucket
  // available (any resolution, at least an hour old) and say so; the
  // reference-age column keeps the comparison honest. The fallback
  // scan is bounded to the first window of recorded history.
  const fallbackReference =
    !(summaryRow?.preferred_reference_exists ?? false) &&
    oldestBucketAt !== null &&
    oldestBucketAt.getTime() <= fallbackCutoff.getTime();
  const fallbackEnd = oldestBucketAt
    ? new Date(
        Math.min(
          fallbackCutoff.getTime(),
          oldestBucketAt.getTime() + windowDays * DAY_MS,
        ),
      )
    : fallbackCutoff;

  const clauses = [nameMatch(params.q)];
  if (params.direction === "up") clauses.push(sql`d.percent > 0`);
  if (params.direction === "down") clauses.push(sql`d.percent < 0`);
  if (params.minPercent !== undefined) {
    clauses.push(sql`abs(d.percent) >= ${params.minPercent}`);
  }
  if (params.minReferencePrice !== undefined) {
    clauses.push(sql`d.reference_sell_price >= ${params.minReferencePrice}`);
  }
  if (params.minSellQuantity !== undefined) {
    clauses.push(
      sql`coalesce(d.sell_quantity, 0) >= ${params.minSellQuantity}`,
    );
  }
  if (params.minBuyQuantity !== undefined) {
    clauses.push(sql`coalesce(d.buy_quantity, 0) >= ${params.minBuyQuantity}`);
  }
  const where = sql.join(clauses, sql` and `);
  const order =
    params.sort === "percent-asc"
      ? sql`d.percent asc, d.item_id asc`
      : params.sort === "abs-desc"
        ? sql`abs(d.absolute) desc, d.item_id asc`
        : params.sort === "combo"
          ? sql`abs(d.combo) desc, d.item_id asc`
          : params.sort === "name"
            ? sql`lower(d.name) asc, d.item_id asc`
            : sql`d.percent desc, d.item_id asc`;

  const reference = fallbackReference
    ? sql`
      select distinct on (item_id) item_id, sell_price, bucket_start
      from price_history
      where sell_price is not null and sell_price > 0
        and bucket_start >= ${oldestBucketAt!.toISOString()}::timestamptz
        and bucket_start <= ${fallbackEnd.toISOString()}::timestamptz
      order by item_id, bucket_start asc
    `
    : sql`
      select distinct on (item_id) item_id, sell_price, bucket_start
      from price_history
      where resolution = ${resolution}
        and sell_price is not null and sell_price > 0
        and bucket_start <= ${target.toISOString()}::timestamptz
        and bucket_start >= ${windowStart.toISOString()}::timestamptz
      order by item_id, bucket_start desc
    `;
  const base = sql`
    with reference as (${reference}), d as (
      select i.id as item_id, i.name, i.icon, i.rarity,
             p.sell_price as current_sell_price,
             p.sell_quantity, p.buy_quantity,
             r.sell_price as reference_sell_price,
             r.bucket_start as reference_at,
             p.sell_price - r.sell_price as absolute,
             (p.sell_price - r.sell_price)::float8 * 100 / r.sell_price
               as percent,
             100 * sign(p.sell_price - r.sell_price)
               * sqrt(abs(p.sell_price - r.sell_price)::float8 / r.sell_price)
             + sign(p.sell_price - r.sell_price)
               * sqrt(abs(p.sell_price - r.sell_price)::float8) / 10
               as combo
      from items i
      join prices_current p on p.item_id = i.id
      join reference r on r.item_id = i.id
      where i.tradable and p.sell_price > 0
    )
  `;
  const [rowsResult, countResult] = await Promise.all([
    db.execute<DeltaSqlRow>(sql`
      ${base}
      select d.item_id, d.name, d.icon, d.rarity,
             d.current_sell_price::float8 as current_sell_price,
             d.sell_quantity::float8 as sell_quantity,
             d.buy_quantity::float8 as buy_quantity,
             d.reference_sell_price::float8 as reference_sell_price,
             d.reference_at, d.absolute::float8 as absolute,
             d.percent, d.combo
      from d
      join items i on i.id = d.item_id
      where ${where}
      order by ${order}
      limit ${limit} offset ${offset}
    `),
    db.execute<{ total: number }>(sql`
      ${base}
      select count(*)::int as total
      from d
      join items i on i.id = d.item_id
      where ${where}
    `),
  ]);

  return {
    rows: rowsResult.rows.map((row): DeltaRow => ({
      itemId: row.item_id,
      name: row.name,
      icon: row.icon,
      rarity: row.rarity,
      currentSellPrice: Math.round(row.current_sell_price),
      sellQuantity: round(row.sell_quantity),
      buyQuantity: round(row.buy_quantity),
      referenceSellPrice: Math.round(row.reference_sell_price),
      referenceAt: new Date(row.reference_at).toISOString(),
      absolute: Math.round(row.absolute),
      percent: row.percent,
      combo: row.combo,
    })),
    total: countResult.rows[0]?.total ?? 0,
    limit,
    offset,
    datasetEmpty: history.oldestBucketAt === null,
    history,
    fallbackReference,
  };
}

// --- Craft everything -----------------------------------------------------------

/** Rating bands for the leveling overview (discipline max is 500). */
export const LEVELING_BANDS: readonly { start: number; end: number }[] = [
  { start: 0, end: 74 },
  { start: 75, end: 149 },
  { start: 150, end: 224 },
  { start: 225, end: 299 },
  { start: 300, end: 399 },
  { start: 400, end: 500 },
];

interface OverviewSqlRow extends Record<string, unknown> {
  discipline: string;
  recipe_count: number;
  output_count: number;
  min_rating: number;
  max_rating: number;
  profitable_count: number;
  best_profit: number | null;
  best_profit_item_id: number | null;
  best_profit_item_name: string | null;
  best_profit_item_icon: string | null;
  best_profit_item_rarity: string | null;
}

interface BandSqlRow extends Record<string, unknown> {
  discipline: string;
  band_start: number;
  recipe_id: number;
  output_item_id: number;
  output_name: string;
  output_icon: string | null;
  output_rarity: string | null;
  min_rating: number;
  cost_to_craft: number | null;
  profit: number | null;
}

/**
 * Honest-scope craft-everything data. The schema has no XP/discovery
 * data, so this cannot compute a true cheapest leveling path; it
 * reports per-discipline coverage, the cheapest known recipe in each
 * rating band, and the aggregate cost of crafting every distinct
 * output once at materialized cheapest-craft costs.
 */
export async function getCraftEverything(
  db: Db | null,
  discipline?: string,
): Promise<CraftEverythingData> {
  const empty: CraftEverythingData = {
    disciplines: [],
    bands: [],
    craftAllOnceCost: null,
    craftableOutputs: 0,
    pricedOutputs: 0,
  };
  if (!db) return empty;

  const bandCase = sql`case
    when r.min_rating < 75 then 0
    when r.min_rating < 150 then 75
    when r.min_rating < 225 then 150
    when r.min_rating < 300 then 225
    when r.min_rating < 400 then 300
    else 400 end`;
  const disciplineClause = discipline
    ? sql`where d.discipline = ${discipline}`
    : sql``;

  const [overviewResult, bandResult, totalsResult] = await Promise.all([
    db.execute<OverviewSqlRow>(sql`
      with per_discipline as (
        select d.discipline,
               count(distinct r.id)::int as recipe_count,
               count(distinct r.output_item_id)::int as output_count,
               min(r.min_rating)::int as min_rating,
               max(r.min_rating)::int as max_rating,
               count(distinct r.output_item_id)
                 filter (where c.profit > 0)::int as profitable_count,
               max(c.profit)::float8 as best_profit
        from recipes r
        cross join lateral jsonb_array_elements_text(r.disciplines)
          as d(discipline)
        left join computed_costs c on c.item_id = r.output_item_id
        group by d.discipline
      ), best as (
        select distinct on (d.discipline)
               d.discipline, r.output_item_id, i.name as output_name,
               i.icon as output_icon, i.rarity as output_rarity
        from recipes r
        cross join lateral jsonb_array_elements_text(r.disciplines)
          as d(discipline)
        join items i on i.id = r.output_item_id
        left join computed_costs c on c.item_id = r.output_item_id
        order by d.discipline, c.profit desc nulls last, r.id asc
      )
      select p.*, b.output_item_id as best_profit_item_id,
             b.output_name as best_profit_item_name,
             b.output_icon as best_profit_item_icon,
             b.output_rarity as best_profit_item_rarity
      from per_discipline p
      left join best b on b.discipline = p.discipline
      order by p.discipline asc
    `),
    db.execute<BandSqlRow>(sql`
      select distinct on (d.discipline, band_start)
             d.discipline, band_start, r.id as recipe_id,
             r.output_item_id, i.name as output_name, i.icon as output_icon,
             i.rarity as output_rarity,
             r.min_rating,
             c.cost_to_craft::float8 as cost_to_craft,
             c.profit::float8 as profit
      from (
        select r.*, ${bandCase} as band_start from recipes r
      ) r
      cross join lateral jsonb_array_elements_text(r.disciplines)
        as d(discipline)
      join items i on i.id = r.output_item_id
      join computed_costs c
        on c.item_id = r.output_item_id and c.recipe_id = r.id
      ${disciplineClause}
      order by d.discipline, band_start,
               c.cost_to_craft asc nulls last, r.id asc
    `),
    db.execute<{
      craft_all_once_cost: number | null;
      craftable_outputs: number;
      priced_outputs: number;
    }>(sql`
      select sum(c.cost_to_craft)::float8 as craft_all_once_cost,
             count(distinct r.output_item_id)::int as craftable_outputs,
             count(distinct r.output_item_id)
               filter (where c.cost_to_craft is not null)::int
               as priced_outputs
      from (select distinct output_item_id from recipes) r
      left join computed_costs c on c.item_id = r.output_item_id
    `),
  ]);

  const bandEnd = new Map(LEVELING_BANDS.map((band) => [band.start, band.end]));
  const totals = totalsResult.rows[0];
  return {
    disciplines: overviewResult.rows.map((row): DisciplineOverview => ({
      discipline: row.discipline,
      recipeCount: row.recipe_count,
      outputCount: row.output_count,
      minRating: row.min_rating,
      maxRating: row.max_rating,
      profitableCount: row.profitable_count,
      bestProfit: round(row.best_profit),
      bestProfitItemId:
        row.best_profit !== null ? row.best_profit_item_id : null,
      bestProfitItemName:
        row.best_profit !== null ? row.best_profit_item_name : null,
      bestProfitItemIcon:
        row.best_profit !== null ? row.best_profit_item_icon : null,
      bestProfitItemRarity:
        row.best_profit !== null ? row.best_profit_item_rarity : null,
    })),
    bands: bandResult.rows.map((row): LevelingBandRow => ({
      discipline: row.discipline,
      bandStart: row.band_start,
      bandEnd: bandEnd.get(row.band_start) ?? row.band_start,
      recipeId: row.recipe_id,
      outputItemId: row.output_item_id,
      outputName: row.output_name,
      outputIcon: row.output_icon,
      outputRarity: row.output_rarity,
      minRating: row.min_rating,
      costToCraft: round(row.cost_to_craft),
      profit: round(row.profit),
    })),
    craftAllOnceCost: round(totals?.craft_all_once_cost ?? null),
    craftableOutputs: totals?.craftable_outputs ?? 0,
    pricedOutputs: totals?.priced_outputs ?? 0,
  };
}
