/**
 * DTOs shared by server queries, internal API routes, and client
 * components. Everything is JSON-safe: copper amounts are integer
 * numbers (safe-integer range, enforced at the DB boundary), dates are
 * ISO strings. Exact rationals from `computed_costs.breakdown` are
 * rounded half-up to copper here; the breakdown keeps the exact values
 * in the database.
 */

export interface ItemSummary {
  id: number;
  name: string;
  type: string;
  rarity: string | null;
  level: number;
  icon: string | null;
  tradable: boolean;
  buyPrice: number | null;
  sellPrice: number | null;
  buyQuantity: number | null;
  sellQuantity: number | null;
}

export interface SearchPage {
  results: ItemSummary[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Data-as-of state shown on every page. `empty` means the database is
 * reachable but ingestion has not populated it yet (the site must work
 * before the first ingest); `unavailable` means no database is
 * configured or queries are failing.
 */
export interface Freshness {
  status: "ok" | "empty" | "unavailable";
  /** When compute last materialized costs/rankings (ISO), if ever. */
  computedAt: string | null;
  /** Newest price observation in the compute snapshot (ISO). */
  priceAsOf: string | null;
  /** Oldest price observation in the compute snapshot (ISO). */
  oldestPriceAt: string | null;
  /** Results are labeled provisional (cold start / stale inputs). */
  provisional: boolean;
  provisionalReasons: string[];
  itemCount: number;
}

export const UNAVAILABLE_FRESHNESS: Freshness = {
  status: "unavailable",
  computedAt: null,
  priceAsOf: null,
  oldestPriceAt: null,
  provisional: true,
  provisionalReasons: ["database-unavailable"],
  itemCount: 0,
};

/** Ranking metric units: copper, or fraction (1 = 100%) for ROI/delta. */
export type MetricKind = "copper" | "fraction";

export interface RankingRow {
  rank: number;
  itemId: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  /** Copper for *-profit; fraction (1 = 100%) for *-roi and delta-*. */
  metric: number | null;
  buyPrice: number | null;
  sellPrice: number | null;
  supply: number | null;
  demand: number | null;
}

export interface RankingCategory {
  category: string;
  title: string;
  description: string;
  metricKind: MetricKind;
  rows: RankingRow[];
}

export interface PricePoint {
  /** Bucket start (ISO). */
  t: string;
  resolution: "hourly" | "daily" | "weekly";
  buyPrice: number | null;
  sellPrice: number | null;
  buyQuantity: number | null;
  sellQuantity: number | null;
}

export type HistoryRange = "7d" | "30d" | "90d" | "1y" | "all";

export interface CurrencyCost {
  currencyId: string;
  currencyName?: string | null | undefined;
  currencyIcon?: string | null | undefined;
  /** Exact amount as a decimal string (rationals can be fractional). */
  amount: string;
}

export interface BreakdownIngredient {
  itemId: number;
  name: string | null;
  icon: string | null;
  rarity?: string | null | undefined;
  /** Quantity per unit of output (can be fractional). */
  quantity: number;
  method: string;
  totalCostCopper: number | null;
  recipeId: number | null;
  forgeRecipeId: number | null;
  vendorName: string | null;
  currencyCosts: CurrencyCost[];
}

export interface BreakdownAlternative {
  method: string;
  recipeId: number | null;
  forgeRecipeId: number | null;
  unitCostCopper: number | null;
  reason: string | null;
}

/** Parsed `computed_costs.breakdown` (shallow). */
export interface CostBreakdown {
  method: string;
  feasible: boolean;
  unitCostCopper: number | null;
  craftCostCopper: number | null;
  directBuyCopper: number | null;
  sellValueCopper: number | null;
  profitCopper: number | null;
  acquisitionProfitCopper: number | null;
  recipeId: number | null;
  forgeRecipeId: number | null;
  vendorName: string | null;
  reason: string | null;
  currencyCosts: CurrencyCost[];
  ingredients: BreakdownIngredient[];
  alternatives: BreakdownAlternative[];
  provisional: boolean;
  provisionalReasons: string[];
  snapshotAt: string | null;
  priceAsOf: string | null;
}

export interface ComputedCost {
  method: string;
  recipeId: number | null;
  costToCraft: number | null;
  directBuy: number | null;
  sellValue: number | null;
  profit: number | null;
  computedAt: string;
  breakdown: CostBreakdown | null;
}

export interface ItemDetail {
  id: number;
  name: string;
  type: string;
  rarity: string | null;
  level: number;
  vendorValue: number;
  icon: string | null;
  chatLink: string | null;
  flags: string[];
  tradable: boolean;
  price: {
    buyPrice: number | null;
    buyQuantity: number | null;
    sellPrice: number | null;
    sellQuantity: number | null;
    updatedAt: string;
  } | null;
  computed: ComputedCost | null;
  history: PricePoint[];
}

export interface RecipeIngredient {
  itemId: number | null;
  itemName: string | null;
  itemIcon: string | null;
  itemRarity?: string | null | undefined;
  currencyId: string | null;
  currencyName: string | null;
  currencyIcon?: string | null | undefined;
  count: number;
}

export interface Recipe {
  id: number;
  type: string;
  outputItemId: number;
  outputName: string | null;
  outputIcon: string | null;
  outputRarity?: string | null | undefined;
  outputCount: number;
  minRating: number;
  disciplines: string[];
  flags: string[];
  ingredients: RecipeIngredient[];
}

export interface ItemRecipes {
  /** Recipes that produce this item. */
  producing: Recipe[];
  /** Recipes that consume this item (capped; see `usedInTotal`). */
  usedIn: Recipe[];
  usedInTotal: number;
}

/** Wiki-sourced rows: render with GFDL attribution. */
export interface VendorOffer {
  id: number;
  vendorName: string | null;
  currencyId: string | null;
  currencyName: string | null;
  currencyIcon?: string | null | undefined;
  costAmount: number;
  quantity: number;
  source: string;
}

export interface AcquisitionSource {
  itemId: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  /** Container chance label (Chance/Choice/Guaranteed/Unknown). */
  chance: string | null;
  quantityMin: number | null;
  quantityMax: number | null;
  /** Salvage yield per item, when this is a salvage source. */
  averageCount: number | null;
  source: string;
}

export interface ItemAcquisition {
  containedIn: AcquisitionSource[];
  salvagedFrom: AcquisitionSource[];
}

export interface ForgeRecipe {
  id: number;
  outputCount: number;
  source: string;
  notes: string | null;
  ingredients: RecipeIngredient[];
}
