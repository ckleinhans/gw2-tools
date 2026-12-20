/**
 * Shared domain types for the calculation core.
 *
 * These mirror the DB schema shapes (packages/db) and GW2 API payloads
 * closely enough that db/web adapters are mechanical mappings, but core
 * imports nothing from db/web: adapters convert rows into these types.
 * All money is integer copper (bigint) or exact Rational; never float.
 */
import type { Copper } from "./money.js";
import type { Rational } from "./rational.js";

export type ItemId = number;
/** Currency slug as in the DB `currencies` table, e.g. "karma", "laurel". */
export type CurrencyId = string;

/** The coin currency: amounts are already copper. */
export const COIN_CURRENCY: CurrencyId = "coin";

/**
 * Raw Trading Post quote for an item, as stored in `prices_current`:
 * `buyPrice` is the highest buy order, `sellPrice` the lowest sell listing.
 * Null/absent means no orders/listings (cold start, account-bound, ...).
 */
export interface PriceQuote {
  buyPrice?: Copper | null;
  sellPrice?: Copper | null;
  buyQuantity?: number | null;
  sellQuantity?: number | null;
  /** Vendor sell value (what a merchant pays you), integer copper. */
  vendorValue?: Copper | null;
}

export type Ingredient =
  | { kind: "item"; itemId: ItemId; count: number }
  | { kind: "currency"; currencyId: CurrencyId; count: number };

export interface Recipe {
  id: number;
  outputItemId: ItemId;
  outputCount: number;
  ingredients: Ingredient[];
  /** Crafting disciplines that can make it; empty/absent = unrestricted. */
  disciplines?: string[];
  minRating?: number;
  /** True when the recipe must be learned from an item (API flag). */
  requiresUnlock?: boolean;
  /** Daily-cooldown recipe (e.g. ascended refinements). Informational. */
  timeGated?: boolean;
}

/** A deterministic Mystic Forge recipe (wiki-sourced, DB `forge_recipes`). */
export interface ForgeRecipe {
  id: number;
  outputItemId: ItemId;
  outputCount: number;
  ingredients: Ingredient[];
}

/** Buy an item from a vendor for a currency amount (DB `vendor_offers`). */
export interface VendorOffer {
  itemId: ItemId;
  currencyId: CurrencyId;
  /** Currency amount paid per `quantity` items received. */
  costAmount: number;
  quantity: number;
  vendorName?: string;
}

/**
 * Everything the solver needs, supplied by the caller (worker materializes
 * from DB; web builds per-request snapshots). Pure data, no I/O.
 */
export interface Catalog {
  prices: ReadonlyMap<ItemId, PriceQuote>;
  recipes: readonly Recipe[];
  forgeRecipes?: readonly ForgeRecipe[];
  vendorOffers?: readonly VendorOffer[];
}

/** How ingredient purchases are priced. */
export type PriceMode =
  /** Place buy orders: highest buy order + 1c (original price_to_buy). */
  | "buy-order"
  /** Buy instantly from the lowest sell listing. */
  | "instant-buy";

/** How a produced/output item is valued when selling. */
export type SellMode =
  /** List undercutting the lowest sell listing by 1c (original price_to_sell). */
  | "list"
  /** Sell instantly into the highest buy order. */
  | "instant-sell"
  /** Replacement/use value: what acquiring it would cost. No TP fees. */
  | "use";

/**
 * Per-user context (Component 9 account data, supplied by caller).
 * Absent fields mean "unknown / assume unrestricted" for anonymous use.
 */
export interface UserContext {
  /** Items already owned; quantity-aware solving consumes these first. */
  ownedItems?: ReadonlyMap<ItemId, number>;
  ownedCurrencies?: ReadonlyMap<CurrencyId, number>;
  /** Recipe ids the account has unlocked. Checked only when provided. */
  unlockedRecipeIds?: ReadonlySet<number>;
  /** Discipline name -> rating. Checked only when provided. */
  disciplines?: ReadonlyMap<string, number>;
  /**
   * Opportunity cost of one unit of each currency, in copper (exact
   * Rational). E.g. karma valued via its best conversion. Currencies
   * without a value are unpriced (see SolverOptions.unpricedCurrency).
   */
  currencyValues?: ReadonlyMap<CurrencyId, Rational>;
}

export interface SolverOptions {
  priceMode?: PriceMode;
  /** Allow crafting-station recipes. Default true. */
  allowCraft?: boolean;
  /** Allow Mystic Forge recipes as an acquisition method. Default true. */
  allowForge?: boolean;
  /** Allow vendor offers. Default true. */
  allowVendor?: boolean;
  /** Allow TP purchase. Default true. */
  allowBuy?: boolean;
  /**
   * What to do when a recipe/vendor offer needs a currency with no
   * opportunity-cost value: "infeasible" (default; that option is skipped)
   * or "zero" (costed at 0 copper but tracked in the breakdown, like the
   * original account-material accounting in the original implementation).
   */
  unpricedCurrency?: "infeasible" | "zero";
  /**
   * Value owned items at zero ("free", default: shopping-list cost) or at
   * their cheapest acquisition cost ("opportunity-cost": true economic
   * cost). Only affects quantity-aware solving.
   */
  ownedValuation?: "free" | "opportunity-cost";
  /** Recursion depth cap as a final cycle backstop. Default 1024. */
  maxDepth?: number;
}
