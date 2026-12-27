import type { RecipeIngredient } from "@/lib/types";

/**
 * DTOs for the Component 8b tool pages (recipes, spread, delta,
 * salvage, bags, forge, exchange, craft, craft-everything).
 *
 * Same conventions as lib/types.ts: JSON-safe, money is integer copper
 * (exact rationals from core are rounded half-up at the server
 * boundary), dates are ISO strings. `null` money means "not priced /
 * not computable from current data" and renders as an em dash with an
 * explanation, never as zero.
 */

export interface ToolPage<T> {
  rows: T[];
  total: number;
  limit: number;
  offset: number;
  /**
   * True when the underlying dataset has no rows at all yet (nothing
   * ingested/computed), as opposed to rows existing but none matching
   * the current filters. Drives honest empty states; optional because
   * older callers may not populate it.
   */
  datasetEmpty?: boolean;
}

// --- Recipes ------------------------------------------------------------------

export interface RecipeRow {
  recipeId: number;
  type: string;
  outputItemId: number;
  outputName: string;
  outputIcon: string | null;
  outputRarity: string | null;
  outputCount: number;
  minRating: number;
  disciplines: string[];
  flags: string[];
  ingredients: RecipeIngredient[];
  /** Cheapest craft cost per output unit (computed_costs), if known. */
  costToCraft: number | null;
  /** Net sell value per output unit after TP fees, if priced. */
  sellValue: number | null;
  /**
   * Craft profit per output unit for the cheapest known craft route.
   * Only attributable to this recipe when `isCheapestRoute` is true;
   * other recipes for the same output share the output-level figure.
   */
  profit: number | null;
  /** profit / costToCraft as a fraction, when both are known. */
  roi: number | null;
  supply: number | null;
  demand: number | null;
  isCheapestRoute: boolean;
}

export const DISCIPLINES = [
  "Armorsmith",
  "Artificer",
  "Chef",
  "Huntsman",
  "Jeweler",
  "Leatherworker",
  "Scribe",
  "Tailor",
  "Weaponsmith",
] as const;
export type Discipline = (typeof DISCIPLINES)[number];

// --- Spread -------------------------------------------------------------------

export interface SpreadRow {
  itemId: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  /** Highest buy order (raw quote). */
  buyPrice: number;
  buyQuantity: number | null;
  /** Lowest sell listing (raw quote). */
  sellPrice: number;
  sellQuantity: number | null;
  /** Buy-order cost: highest buy + 1c (core priceToBuy). */
  buyCost: number;
  /** Relist price: lowest sell - 1c (core priceToSell). */
  listPrice: number;
  /** Net proceeds at listPrice after the 5% + 10% TP fees. */
  netProceeds: number;
  /** netProceeds - buyCost; can be negative. */
  profit: number;
  /** profit / buyCost as a fraction. */
  roi: number;
  /** 5% listing fee at listPrice; each relist costs this again. */
  relistFee: number;
  /** Whole relists the profit can absorb. */
  relistsAffordable: number;
}

// --- Delta --------------------------------------------------------------------

export interface DeltaRow {
  itemId: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  currentSellPrice: number;
  sellQuantity: number | null;
  buyQuantity: number | null;
  referenceSellPrice: number;
  /** Reference bucket start (ISO). */
  referenceAt: string;
  /** current - reference, copper. */
  absolute: number;
  /** Percent change (25 means +25%). */
  percent: number;
  /** Combo score blending percent and absolute movement. */
  combo: number;
}

export type DeltaWindow = "1d" | "7d" | "30d";

/** How much price history exists, for delta empty states and banners. */
export interface DeltaHistorySummary {
  /** Oldest recorded price bucket (ISO), or null if none. */
  oldestBucketAt: string | null;
  /** Newest recorded price bucket (ISO), or null if none. */
  newestBucketAt: string | null;
  /** Tradable items with a current sell price to compare. */
  pricedItemCount: number;
}

export interface DeltaPage extends ToolPage<DeltaRow> {
  history: DeltaHistorySummary;
  /**
   * True when no bucket exists at the requested window yet, so rows
   * compare against the oldest bucket available instead. The
   * reference-age column shows how old each comparison really is.
   */
  fallbackReference: boolean;
}

// --- Expected-value tables (bags / salvage / forge) ---------------------------

export interface DropDetail {
  itemId: number | null;
  itemName: string | null;
  itemIcon: string | null;
  itemRarity?: string | null | undefined;
  currencyId: string | null;
  currencyName: string | null;
  currencyIcon?: string | null | undefined;
  /** Expected count per opening/salvage. */
  averageCount: number;
  sampleSize: number | null;
  /** Winning yield source for this drop. */
  source: string;
  /** Every source that described this drop. */
  sources: string[];
  confidence: "high" | "medium" | "low" | "unknown";
  /** Winning yield was measured more than a year ago. */
  stale: boolean;
  observedAt: string | null;
  /** Expected copper contribution; null when the drop is unpriced. */
  valueCopper: number | null;
}

export interface ContainerRow {
  containerItemId: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  /** Joined yield sources, e.g. "curated-2026, wiki". */
  source: string;
  sources: string[];
  /** Weakest confidence among the resolved drops. */
  confidence: "high" | "medium" | "low" | "unknown";
  stale: boolean;
  /** Chance/Choice contents with no yield: EV is partial. */
  missingYieldContents: number;
  /** Yield drops absent from the contents record. */
  unlistedYieldDrops: number;
  /** Expected gross contents value per opening. */
  expectedValue: number;
  /** Cheapest acquisition cost of the container itself. */
  containerCost: number | null;
  /** expectedValue - containerCost; null when incomplete/unpriced. */
  profit: number | null;
  /** Drops that could not be valued; EV is partial when > 0. */
  unpricedDrops: number;
  /** Smallest sample size among drops, when reported. */
  minSampleSize: number | null;
  drops: DropDetail[];
}

export interface SalvageRow {
  /** Null for generic type/rarity targets. */
  itemId: number | null;
  itemName: string | null;
  itemIcon: string | null;
  itemType: string | null;
  rarity: string | null;
  kitItemId: number | null;
  kitName: string | null;
  kitIcon: string | null;
  kitRarity?: string | null | undefined;
  source: string;
  sources: string[];
  confidence: "high" | "medium" | "low" | "unknown";
  stale: boolean;
  /** Expected gross salvage value per salvage. */
  expectedValue: number;
  /** Kit cost per use; null when kit/uses/cost are unknown. */
  kitCostPerUse: number | null;
  /** expectedValue - kitCostPerUse; null when kit cost is unknown. */
  netValue: number | null;
  /** Cheapest acquisition cost of the salvaged item (specific rows). */
  itemCost: number | null;
  /** netValue - itemCost; null for generic rows or unknown inputs. */
  profit: number | null;
  unpricedDrops: number;
  minSampleSize: number | null;
  /** Why net/profit could not be computed, when applicable. */
  note: string | null;
  drops: DropDetail[];
}

export interface ForgeRow {
  forgeRecipeId: number;
  outputItemId: number;
  outputName: string;
  outputIcon: string | null;
  outputRarity: string | null;
  outputCount: number;
  source: string;
  notes: string | null;
  ingredients: RecipeIngredient[];
  /** Ingredient acquisition cost per forge batch. */
  batchCost: number | null;
  /** Net sell value of the whole batch output. */
  batchSellValue: number | null;
  /** batchSellValue - batchCost. */
  profit: number | null;
  /** Why cost/profit could not be computed, when applicable. */
  note: string | null;
}

// --- Exchange -----------------------------------------------------------------

export interface GemQuoteDto {
  pair: "gems_to_gold" | "gold_to_gems";
  coinsPerGem: number;
  quantity: number;
  recordedAt: string;
}

export interface CurrencyValueRow {
  currencyId: string;
  name: string;
  icon: string | null;
  /** Opportunity cost per unit, copper (may be fractional pre-round). */
  copperPerUnit: number | null;
  /** Winning conversion route label, humanized. */
  via: string | null;
}

export interface VendorRouteRow {
  currencyId: string;
  currencyName: string | null;
  currencyIcon?: string | null | undefined;
  vendorName: string | null;
  itemId: number;
  itemName: string;
  itemIcon: string | null;
  itemRarity?: string | null | undefined;
  /** Currency amount paid per purchase. */
  costAmount: number;
  quantity: number;
  /** Copper value received per currency unit spent. */
  copperPerUnit: number;
  source: string;
}

export interface ExchangeRecipeAmount {
  label: string;
  count: number;
  itemId?: number | null | undefined;
  itemIcon?: string | null | undefined;
  itemRarity?: string | null | undefined;
  currencyIcon?: string | null | undefined;
}

export interface ExchangeRecipeRow {
  id: number;
  name: string;
  source: string;
  inputs: ExchangeRecipeAmount[];
  outputs: ExchangeRecipeAmount[];
}

export interface ExchangeData {
  quotes: GemQuoteDto[];
  /** Round-trip spread as a fraction, when both quotes exist. */
  spreadFraction: number | null;
  currencies: CurrencyValueRow[];
  unpricedCurrencies: string[];
  vendorRoutes: VendorRouteRow[];
  exchangeRecipes: ExchangeRecipeRow[];
  /** True when exchange_recipes has no rows (no ingestion yet). */
  exchangeRecipesEmpty: boolean;
}

// --- Craft list ---------------------------------------------------------------

export interface CraftTargetInput {
  itemId: number;
  quantity: number;
}

export interface CraftTargetResult {
  itemId: number;
  name: string | null;
  icon: string | null;
  rarity: string | null;
  quantity: number;
  feasible: boolean;
  /** Exact total copper cost for this target (rounded half-up). */
  totalCost: number | null;
  /** Cheapest acquisition method for one unit, when known. */
  method: string | null;
  reasons: string[];
}

export interface CraftShoppingEntry {
  itemId: number;
  name: string | null;
  icon: string | null;
  rarity: string | null;
  quantity: number;
  unitPrice: number;
  totalCost: number;
}

export interface CraftVendorPurchase {
  itemId: number;
  name: string | null;
  icon?: string | null | undefined;
  rarity?: string | null | undefined;
  quantity: number;
  currencyId: string;
  currencyName: string | null;
  currencyAmount: number;
  vendorName: string | null;
}

export interface CraftStepDto {
  recipeId: number;
  method: "craft" | "forge";
  outputItemId: number;
  outputName: string | null;
  outputIcon?: string | null | undefined;
  outputRarity?: string | null | undefined;
  batches: number;
  produced: number;
  surplus: number;
}

export interface CraftOwnedUsedEntry {
  itemId: number;
  name: string | null;
  icon: string | null;
  rarity: string | null;
  quantity: number;
}

export interface CraftResult {
  targets: CraftTargetResult[];
  shoppingList: CraftShoppingEntry[];
  vendorPurchases: CraftVendorPurchase[];
  crafts: CraftStepDto[];
  currencySpent: {
    currencyId: string;
    currencyName: string | null;
    currencyIcon?: string | null | undefined;
    amount: number;
  }[];
  /** Sum of feasible target costs; null when any target is infeasible. */
  totalCost: number | null;
  /** Trading-post shopping total only (excludes currency value). */
  shoppingTotal: number;
  priceMode: "buy-order" | "instant-buy";
  /** Owned items the solver consumed (empty unless account applied). */
  ownedUsed: CraftOwnedUsedEntry[];
  /** True when account inventory/unlocks/disciplines were applied. */
  accountApplied: boolean;
  /** Distinct items in the bounded solver catalog closure. */
  catalogSize: number;
  /** True when the closure hit its safety cap (results may be partial). */
  truncated: boolean;
}

// --- Craft everything ---------------------------------------------------------

export interface DisciplineOverview {
  discipline: string;
  recipeCount: number;
  outputCount: number;
  minRating: number;
  maxRating: number;
  profitableCount: number;
  bestProfit: number | null;
  bestProfitItemId: number | null;
  bestProfitItemName: string | null;
  bestProfitItemIcon?: string | null | undefined;
  bestProfitItemRarity?: string | null | undefined;
}

export interface LevelingBandRow {
  discipline: string;
  bandStart: number;
  bandEnd: number;
  recipeId: number;
  outputItemId: number;
  outputName: string;
  outputIcon: string | null;
  outputRarity?: string | null | undefined;
  minRating: number;
  costToCraft: number | null;
  profit: number | null;
}

export interface CraftEverythingData {
  disciplines: DisciplineOverview[];
  bands: LevelingBandRow[];
  /** Sum of cheapest craft cost over every distinct craftable output. */
  craftAllOnceCost: number | null;
  craftableOutputs: number;
  pricedOutputs: number;
}
