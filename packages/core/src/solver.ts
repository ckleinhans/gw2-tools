/**
 * Recursive cheapest-acquisition solver: buy vs craft vs forge vs vendor.
 *
 * Port of original `calculate_materials` (the original implementation) with its
 * semantics made explicit and its float/taboo-string machinery replaced:
 * - Buy-order price is highest buy order + 1c and list price is lowest sell
 *   listing - 1c (the original implementation), minimum 2c / 1c.
 * - Cycle safety: original threaded a "(id)(id)" taboo string and force-bought
 *   cyclic ingredients (the original implementation). Here a recipe/forge branch
 *   that revisits an ancestor item is infeasible; other branches (buy,
 *   vendor, another recipe) still compete.
 * - Multiple recipes per output item: all compete, cheapest wins (original
 *   kept one recipe per output in `recipe_id_by_output_id`).
 * - Pure cheapest wins. Original preferred crafting when within 5% + 5c of
 *   buying (the original implementation) and force-bought low-velocity materials;
 *   that presentation bias is not ported — callers get every evaluated
 *   alternative and can apply their own preference. See README.md.
 * - Costs are exact Rationals per unit; a recipe yielding 10 items at 95c
 *   of ingredients costs exactly 19/2 c per unit, never a rounded float.
 *
 * Two entry points:
 * - `unitCost`: memoized per-unit cheapest cost, ignoring owned quantities.
 *   This is the materialization path (Component 6 compute-costs).
 * - `quantity`: quantity-aware solving that consumes owned items/currencies
 *   first and produces an aggregated shopping list. Batch rounding
 *   (ceil to whole crafts/vendor packs) applies here, not in unitCost.
 */
import { netProceeds, type Copper } from "./money.js";
import {
  add,
  compare,
  div,
  mul,
  rational,
  rationalFromInt,
  RATIONAL_ZERO,
  type Rational,
} from "./rational.js";
import {
  COIN_CURRENCY,
  type Catalog,
  type CurrencyId,
  type ForgeRecipe,
  type Ingredient,
  type ItemId,
  type PriceMode,
  type PriceQuote,
  type Recipe,
  type SellMode,
  type SolverOptions,
  type UserContext,
  type VendorOffer,
} from "./types.js";

export type AcquisitionMethod = "buy" | "craft" | "forge" | "vendor" | "owned";

export interface CurrencyAmount {
  currencyId: CurrencyId;
  amount: Rational;
}

export interface BreakdownNode {
  itemId: ItemId;
  /** Units this node accounts for (fractional only in unit-cost trees). */
  quantity: Rational;
  method: AcquisitionMethod | "unavailable";
  /** Exact cost for `quantity` units; null when unavailable. */
  totalCost: Rational | null;
  recipeId?: number;
  vendorName?: string;
  /** Currency spent at this node (already valued into totalCost if priced). */
  currencyCosts: CurrencyAmount[];
  ingredients: BreakdownNode[];
  /** Why this branch is unavailable, when it is. */
  reason?: string;
}

export interface EvaluatedAlternative {
  method: AcquisitionMethod;
  recipeId?: number;
  /** Per-unit cost; null when infeasible. */
  unitCost: Rational | null;
  reason?: string;
}

export interface UnitCostResult {
  itemId: ItemId;
  feasible: boolean;
  /** Cheapest exact per-unit cost in copper; null when infeasible. */
  unitCost: Rational | null;
  method: AcquisitionMethod | "unavailable";
  recipeId?: number;
  breakdown: BreakdownNode;
  alternatives: EvaluatedAlternative[];
}

export interface ShoppingEntry {
  itemId: ItemId;
  quantity: number;
  unitPrice: Copper;
  totalCost: Copper;
}

export interface VendorPurchase {
  itemId: ItemId;
  quantity: number;
  currencyId: CurrencyId;
  currencyAmount: number;
  vendorName?: string;
}

export interface CraftStep {
  recipeId: number;
  method: "craft" | "forge";
  outputItemId: ItemId;
  batches: number;
  produced: number;
  /** Produced beyond the quantity needed at that node. */
  surplus: number;
}

export interface QuantityResult {
  itemId: ItemId;
  quantity: number;
  feasible: boolean;
  /** Exact total copper cost (owned valued per SolverOptions). */
  totalCost: Rational | null;
  breakdown: BreakdownNode;
  /** Aggregated TP purchases. */
  shoppingList: ShoppingEntry[];
  vendorPurchases: VendorPurchase[];
  crafts: CraftStep[];
  ownedUsed: { itemId: ItemId; quantity: number }[];
  /** Net currency spent beyond owned balances, by currency. */
  currencySpent: CurrencyAmount[];
  reasons: string[];
}

export interface Solver {
  unitCost(itemId: ItemId): UnitCostResult;
  solveAll(itemIds: Iterable<ItemId>): Map<ItemId, UnitCostResult>;
  quantity(itemId: ItemId, quantity: number): QuantityResult;
  /**
   * Solve several targets against ONE shared owned inventory, in
   * order: owned items/currencies consumed by an earlier target are
   * gone for later ones (no double-counting the same stack).
   * Batch surplus is still per-target, not credited across targets.
   */
  quantityMany(
    targets: readonly { itemId: ItemId; quantity: number }[],
  ): QuantityResult[];
}

// --- Price helpers -----------------------------------------------------------

function positive(value: Copper | null | undefined): Copper | null {
  return value != null && value > 0n ? value : null;
}

/** Cost to acquire one unit from the TP under `mode`; null if no quote. */
export function priceToBuy(
  quote: PriceQuote | undefined,
  mode: PriceMode,
): Copper | null {
  if (!quote) return null;
  if (mode === "instant-buy") return positive(quote.sellPrice);
  const buy = positive(quote.buyPrice);
  // Outbid the highest buy order by 1c; original floor was 2c.
  return buy === null ? null : buy + 1n < 2n ? 2n : buy + 1n;
}

/** Price to list at, undercutting the lowest sell listing by 1c. */
export function priceToSell(quote: PriceQuote | undefined): Copper | null {
  const sell = quote ? positive(quote.sellPrice) : null;
  if (sell === null) return null;
  return sell - 1n < 1n ? 1n : sell - 1n;
}

/**
 * Exact copper value of one unit sold/used under `mode`, net of TP fees
 * where fees apply. Null when the needed quote is absent (zero-price
 * cold start yields null, never NaN — the original division-by-zero class).
 */
export function sellValue(
  quote: PriceQuote | undefined,
  mode: SellMode,
): Rational | null {
  if (!quote) return null;
  if (mode === "use") {
    const cost =
      priceToBuy(quote, "buy-order") ?? priceToBuy(quote, "instant-buy");
    return cost === null ? null : rational(cost);
  }
  const price = mode === "list" ? priceToSell(quote) : positive(quote.buyPrice);
  return price === null ? null : rational(netProceeds(price));
}

// --- Solver ------------------------------------------------------------------

interface ResolvedOptions {
  priceMode: PriceMode;
  allowCraft: boolean;
  allowForge: boolean;
  allowVendor: boolean;
  allowBuy: boolean;
  unpricedCurrency: "infeasible" | "zero";
  ownedValuation: "free" | "opportunity-cost";
  maxDepth: number;
}

function resolveOptions(options?: SolverOptions): ResolvedOptions {
  return {
    priceMode: options?.priceMode ?? "buy-order",
    allowCraft: options?.allowCraft ?? true,
    allowForge: options?.allowForge ?? true,
    allowVendor: options?.allowVendor ?? true,
    allowBuy: options?.allowBuy ?? true,
    unpricedCurrency: options?.unpricedCurrency ?? "infeasible",
    ownedValuation: options?.ownedValuation ?? "free",
    maxDepth: options?.maxDepth ?? 1024,
  };
}

const METHOD_PRIORITY: Record<AcquisitionMethod, number> = {
  buy: 0,
  vendor: 1,
  craft: 2,
  forge: 3,
  owned: 4,
};

export function createSolver(
  catalog: Catalog,
  user?: UserContext,
  options?: SolverOptions,
): Solver {
  const opts = resolveOptions(options);
  const recipesByOutput = new Map<ItemId, Recipe[]>();
  for (const recipe of catalog.recipes) {
    const list = recipesByOutput.get(recipe.outputItemId) ?? [];
    list.push(recipe);
    recipesByOutput.set(recipe.outputItemId, list);
  }
  const forgeByOutput = new Map<ItemId, ForgeRecipe[]>();
  for (const recipe of catalog.forgeRecipes ?? []) {
    const list = forgeByOutput.get(recipe.outputItemId) ?? [];
    list.push(recipe);
    forgeByOutput.set(recipe.outputItemId, list);
  }
  const vendorByItem = new Map<ItemId, VendorOffer[]>();
  for (const offer of catalog.vendorOffers ?? []) {
    const list = vendorByItem.get(offer.itemId) ?? [];
    list.push(offer);
    vendorByItem.set(offer.itemId, list);
  }
  for (const list of recipesByOutput.values()) list.sort((a, b) => a.id - b.id);
  for (const list of forgeByOutput.values()) list.sort((a, b) => a.id - b.id);

  const memo = new Map<ItemId, UnitCostResult>();

  function recipeEligible(recipe: Recipe): string | null {
    if (
      recipe.requiresUnlock &&
      user?.unlockedRecipeIds &&
      !user.unlockedRecipeIds.has(recipe.id)
    ) {
      return "recipe not unlocked";
    }
    if (
      user?.disciplines &&
      recipe.disciplines &&
      recipe.disciplines.length > 0
    ) {
      const rating = recipe.minRating ?? 0;
      const ok = recipe.disciplines.some(
        (d) => (user.disciplines?.get(d) ?? 0) >= rating,
      );
      if (!ok) return "discipline rating too low";
    }
    return null;
  }

  /** Copper value of `count` units of a currency; null when unpriced. */
  function currencyCost(
    currencyId: CurrencyId,
    count: Rational,
  ): Rational | null {
    if (currencyId === COIN_CURRENCY) return count;
    const value = user?.currencyValues?.get(currencyId);
    if (value) return mul(value, count);
    return opts.unpricedCurrency === "zero" ? RATIONAL_ZERO : null;
  }

  interface Branch {
    method: AcquisitionMethod;
    recipeId?: number;
    vendorName?: string;
    /** Per-unit cost of the output item. */
    unitCost: Rational;
    node: BreakdownNode;
    tainted: boolean;
  }

  interface UnitOutcome {
    result: UnitCostResult;
    /** True when a cycle cut influenced this result; do not memoize. */
    tainted: boolean;
  }

  function ingredientUnitCost(
    ingredient: Ingredient,
    visiting: ReadonlySet<ItemId>,
    depth: number,
  ):
    | {
        cost: Rational;
        node: BreakdownNode | null;
        currency: CurrencyAmount[];
        tainted: boolean;
      }
    | { error: string; tainted: boolean } {
    if (ingredient.kind === "currency") {
      const amount = rationalFromInt(ingredient.count);
      const cost = currencyCost(ingredient.currencyId, amount);
      if (cost === null) {
        return {
          error: `unpriced currency ${ingredient.currencyId}`,
          tainted: false,
        };
      }
      return {
        cost,
        node: null,
        currency: [{ currencyId: ingredient.currencyId, amount }],
        tainted: false,
      };
    }
    const sub = solveUnit(ingredient.itemId, visiting, depth + 1);
    if (!sub.result.feasible || sub.result.unitCost === null) {
      return {
        error: `ingredient ${ingredient.itemId} unavailable`,
        tainted: sub.tainted,
      };
    }
    const count = rationalFromInt(ingredient.count);
    return {
      cost: mul(sub.result.unitCost, count),
      node: scaleNode(sub.result.breakdown, count),
      currency: [],
      tainted: sub.tainted,
    };
  }

  function scaleNode(node: BreakdownNode, factor: Rational): BreakdownNode {
    // Breakdown nodes are immutable; share subtrees when unscaled so
    // solveAll over a deep catalog stays linear instead of copying the
    // whole tree at every level. (Serializing a breakdown still expands
    // it; materialization should store shallow breakdowns per item.)
    if (factor.numerator === 1n && factor.denominator === 1n) return node;
    return {
      ...node,
      quantity: mul(node.quantity, factor),
      totalCost: node.totalCost === null ? null : mul(node.totalCost, factor),
      currencyCosts: node.currencyCosts.map((c) => ({
        currencyId: c.currencyId,
        amount: mul(c.amount, factor),
      })),
      ingredients: node.ingredients.map((child) => scaleNode(child, factor)),
    };
  }

  function recipeBranch(
    itemId: ItemId,
    recipe: Recipe | ForgeRecipe,
    method: "craft" | "forge",
    visiting: ReadonlySet<ItemId>,
    depth: number,
  ): Branch | { error: string; tainted: boolean } {
    if (recipe.outputCount <= 0) {
      throw new RangeError(`recipe ${recipe.id}: outputCount must be positive`);
    }
    let total = RATIONAL_ZERO;
    let tainted = false;
    const children: BreakdownNode[] = [];
    const currencies: CurrencyAmount[] = [];
    for (const ingredient of recipe.ingredients) {
      if (ingredient.count <= 0) {
        throw new RangeError(
          `recipe ${recipe.id}: ingredient count must be positive`,
        );
      }
      const part = ingredientUnitCost(ingredient, visiting, depth);
      if ("error" in part)
        return { error: part.error, tainted: tainted || part.tainted };
      total = add(total, part.cost);
      tainted = tainted || part.tainted;
      if (part.node) children.push(part.node);
      currencies.push(...part.currency);
    }
    const output = rationalFromInt(recipe.outputCount);
    const unitCost = div(total, output);
    return {
      method,
      recipeId: recipe.id,
      unitCost,
      tainted,
      node: {
        itemId,
        quantity: rational(1n),
        method,
        totalCost: unitCost,
        recipeId: recipe.id,
        currencyCosts: currencies.map((c) => ({
          currencyId: c.currencyId,
          amount: div(c.amount, output),
        })),
        ingredients: children.map((child) =>
          scaleNode(child, div(rational(1n), output)),
        ),
      },
    };
  }

  function solveUnit(
    itemId: ItemId,
    visiting: ReadonlySet<ItemId>,
    depth: number,
  ): UnitOutcome {
    const cached = memo.get(itemId);
    if (cached) return { result: cached, tainted: false };

    const alternatives: EvaluatedAlternative[] = [];
    const branches: Branch[] = [];
    let tainted = false;
    const cyclic = visiting.has(itemId);

    if (opts.allowBuy) {
      const price = priceToBuy(catalog.prices.get(itemId), opts.priceMode);
      if (price !== null) {
        const unitCost = rational(price);
        branches.push({
          method: "buy",
          unitCost,
          tainted: false,
          node: {
            itemId,
            quantity: rational(1n),
            method: "buy",
            totalCost: unitCost,
            currencyCosts: [],
            ingredients: [],
          },
        });
        alternatives.push({ method: "buy", unitCost });
      } else {
        alternatives.push({
          method: "buy",
          unitCost: null,
          reason: "no TP quote",
        });
      }
    }

    if (opts.allowVendor) {
      for (const offer of vendorByItem.get(itemId) ?? []) {
        if (offer.quantity <= 0 || offer.costAmount < 0) {
          throw new RangeError(
            `vendor offer for ${itemId}: invalid amount/quantity`,
          );
        }
        const perPack = currencyCost(
          offer.currencyId,
          rationalFromInt(offer.costAmount),
        );
        if (perPack === null) {
          alternatives.push({
            method: "vendor",
            unitCost: null,
            reason: `unpriced currency ${offer.currencyId}`,
          });
          continue;
        }
        const unitCost = div(perPack, rationalFromInt(offer.quantity));
        branches.push({
          method: "vendor",
          unitCost,
          tainted: false,
          ...(offer.vendorName ? { vendorName: offer.vendorName } : {}),
          node: {
            itemId,
            quantity: rational(1n),
            method: "vendor",
            totalCost: unitCost,
            ...(offer.vendorName ? { vendorName: offer.vendorName } : {}),
            currencyCosts: [
              {
                currencyId: offer.currencyId,
                amount: div(
                  rationalFromInt(offer.costAmount),
                  rationalFromInt(offer.quantity),
                ),
              },
            ],
            ingredients: [],
          },
        });
        alternatives.push({ method: "vendor", unitCost });
      }
    }

    const nextVisiting = new Set(visiting).add(itemId);
    const tryRecipes = (
      recipes: readonly (Recipe | ForgeRecipe)[],
      method: "craft" | "forge",
    ) => {
      for (const recipe of recipes) {
        if (cyclic) {
          alternatives.push({
            method,
            recipeId: recipe.id,
            unitCost: null,
            reason: "cycle",
          });
          tainted = true;
          continue;
        }
        if (depth >= opts.maxDepth) {
          alternatives.push({
            method,
            recipeId: recipe.id,
            unitCost: null,
            reason: "max depth",
          });
          tainted = true;
          continue;
        }
        if (method === "craft") {
          const ineligible = recipeEligible(recipe as Recipe);
          if (ineligible) {
            alternatives.push({
              method,
              recipeId: recipe.id,
              unitCost: null,
              reason: ineligible,
            });
            continue;
          }
        }
        const branch = recipeBranch(
          itemId,
          recipe,
          method,
          nextVisiting,
          depth,
        );
        if ("error" in branch) {
          alternatives.push({
            method,
            recipeId: recipe.id,
            unitCost: null,
            reason: branch.error,
          });
          tainted = tainted || branch.tainted;
        } else {
          branches.push(branch);
          alternatives.push({
            method,
            recipeId: recipe.id,
            unitCost: branch.unitCost,
          });
          tainted = tainted || branch.tainted;
        }
      }
    };
    if (opts.allowCraft) tryRecipes(recipesByOutput.get(itemId) ?? [], "craft");
    if (opts.allowForge) tryRecipes(forgeByOutput.get(itemId) ?? [], "forge");

    branches.sort((a, b) => {
      const byCost = compare(a.unitCost, b.unitCost);
      if (byCost !== 0) return byCost;
      const byMethod = METHOD_PRIORITY[a.method] - METHOD_PRIORITY[b.method];
      if (byMethod !== 0) return byMethod;
      return (a.recipeId ?? 0) - (b.recipeId ?? 0);
    });

    const best = branches[0];
    const result: UnitCostResult = best
      ? {
          itemId,
          feasible: true,
          unitCost: best.unitCost,
          method: best.method,
          ...(best.recipeId !== undefined ? { recipeId: best.recipeId } : {}),
          breakdown: best.node,
          alternatives,
        }
      : {
          itemId,
          feasible: false,
          unitCost: null,
          method: "unavailable",
          breakdown: {
            itemId,
            quantity: rational(1n),
            method: "unavailable",
            totalCost: null,
            currencyCosts: [],
            ingredients: [],
            reason:
              alternatives
                .map((a) => `${a.method}: ${a.reason ?? "infeasible"}`)
                .join("; ") || "no acquisition method",
          },
          alternatives,
        };
    if (!tainted) memo.set(itemId, result);
    return { result, tainted };
  }

  // --- Quantity-aware solving ------------------------------------------------

  interface Inventory {
    items: Map<ItemId, number>;
    currencies: Map<CurrencyId, number>;
  }

  function cloneInventory(inv: Inventory): Inventory {
    return { items: new Map(inv.items), currencies: new Map(inv.currencies) };
  }

  interface QtyOutcome {
    feasible: boolean;
    totalCost: Rational;
    node: BreakdownNode;
    shopping: ShoppingEntry[];
    vendorPurchases: VendorPurchase[];
    crafts: CraftStep[];
    ownedUsed: Map<ItemId, number>;
    currencySpent: Map<CurrencyId, Rational>;
    reasons: string[];
  }

  function emptyOutcome(node: BreakdownNode): QtyOutcome {
    return {
      feasible: false,
      totalCost: RATIONAL_ZERO,
      node,
      shopping: [],
      vendorPurchases: [],
      crafts: [],
      ownedUsed: new Map(),
      currencySpent: new Map(),
      reasons: [],
    };
  }

  function mergeInto(target: QtyOutcome, part: QtyOutcome): void {
    target.totalCost = add(target.totalCost, part.totalCost);
    target.shopping.push(...part.shopping);
    target.vendorPurchases.push(...part.vendorPurchases);
    target.crafts.push(...part.crafts);
    for (const [id, n] of part.ownedUsed) {
      target.ownedUsed.set(id, (target.ownedUsed.get(id) ?? 0) + n);
    }
    for (const [id, amount] of part.currencySpent) {
      target.currencySpent.set(
        id,
        add(target.currencySpent.get(id) ?? RATIONAL_ZERO, amount),
      );
    }
  }

  /** Spend `count` of a currency from inventory; value the remainder. */
  function spendCurrency(
    inv: Inventory,
    currencyId: CurrencyId,
    count: number,
  ): { cost: Rational; spentBeyondOwned: Rational } | null {
    const owned = inv.currencies.get(currencyId) ?? 0;
    const fromOwned = Math.min(owned, count);
    inv.currencies.set(currencyId, owned - fromOwned);
    const remainder = count - fromOwned;
    if (remainder === 0)
      return { cost: RATIONAL_ZERO, spentBeyondOwned: RATIONAL_ZERO };
    const cost = currencyCost(currencyId, rationalFromInt(remainder));
    if (cost === null) return null;
    return { cost, spentBeyondOwned: rationalFromInt(remainder) };
  }

  function solveQty(
    itemId: ItemId,
    quantity: number,
    inv: Inventory,
    visiting: ReadonlySet<ItemId>,
    depth: number,
  ): QtyOutcome {
    const node: BreakdownNode = {
      itemId,
      quantity: rationalFromInt(quantity),
      method: "unavailable",
      totalCost: null,
      currencyCosts: [],
      ingredients: [],
    };
    if (quantity === 0) {
      return {
        ...emptyOutcome({ ...node, method: "owned", totalCost: RATIONAL_ZERO }),
        feasible: true,
      };
    }

    // Owned first (greedy; see header). Owned cost is constant across the
    // remaining acquisition options, so it does not affect the choice.
    const ownedAvailable = inv.items.get(itemId) ?? 0;
    const ownedUsedCount = Math.min(ownedAvailable, quantity);
    let ownedCost = RATIONAL_ZERO;
    if (ownedUsedCount > 0 && opts.ownedValuation === "opportunity-cost") {
      const unit = solveUnit(itemId, new Set(), 0).result;
      if (unit.unitCost !== null) {
        ownedCost = mul(unit.unitCost, rationalFromInt(ownedUsedCount));
      }
    }
    const remaining = quantity - ownedUsedCount;

    interface Candidate {
      outcome: QtyOutcome;
      inv: Inventory;
    }
    const candidates: Candidate[] = [];
    const reasons: string[] = [];

    const baseInv = cloneInventory(inv);
    baseInv.items.set(itemId, ownedAvailable - ownedUsedCount);

    const finish = (outcome: QtyOutcome, candInv: Inventory): Candidate => {
      outcome.totalCost = add(outcome.totalCost, ownedCost);
      if (ownedUsedCount > 0) {
        outcome.ownedUsed.set(
          itemId,
          (outcome.ownedUsed.get(itemId) ?? 0) + ownedUsedCount,
        );
        if (remaining === 0) outcome.node.method = "owned";
      }
      outcome.node.totalCost = outcome.totalCost;
      outcome.feasible = true;
      return { outcome, inv: candInv };
    };

    if (remaining === 0) {
      candidates.push(finish(emptyOutcome(node), baseInv));
    } else {
      if (opts.allowBuy) {
        const price = priceToBuy(catalog.prices.get(itemId), opts.priceMode);
        if (price !== null) {
          const outcome = emptyOutcome({ ...node, method: "buy" });
          outcome.totalCost = rational(price * BigInt(remaining));
          outcome.shopping.push({
            itemId,
            quantity: remaining,
            unitPrice: price,
            totalCost: price * BigInt(remaining),
          });
          candidates.push(finish(outcome, cloneInventory(baseInv)));
        } else {
          reasons.push("buy: no TP quote");
        }
      }

      if (opts.allowVendor) {
        for (const offer of vendorByItem.get(itemId) ?? []) {
          const packs = Math.ceil(remaining / offer.quantity);
          const candInv = cloneInventory(baseInv);
          const spend = spendCurrency(
            candInv,
            offer.currencyId,
            packs * offer.costAmount,
          );
          if (spend === null) {
            reasons.push(`vendor: unpriced currency ${offer.currencyId}`);
            continue;
          }
          const outcome = emptyOutcome({
            ...node,
            method: "vendor",
            ...(offer.vendorName ? { vendorName: offer.vendorName } : {}),
            currencyCosts: [
              {
                currencyId: offer.currencyId,
                amount: rationalFromInt(packs * offer.costAmount),
              },
            ],
          });
          outcome.totalCost = spend.cost;
          outcome.vendorPurchases.push({
            itemId,
            quantity: packs * offer.quantity,
            currencyId: offer.currencyId,
            currencyAmount: packs * offer.costAmount,
            ...(offer.vendorName ? { vendorName: offer.vendorName } : {}),
          });
          if (spend.spentBeyondOwned.numerator !== 0n) {
            outcome.currencySpent.set(offer.currencyId, spend.spentBeyondOwned);
          }
          candidates.push(finish(outcome, candInv));
        }
      }

      const tryQtyRecipes = (
        recipes: readonly (Recipe | ForgeRecipe)[],
        method: "craft" | "forge",
      ) => {
        for (const recipe of recipes) {
          if (visiting.has(itemId)) {
            reasons.push(`${method} ${recipe.id}: cycle`);
            continue;
          }
          if (depth >= opts.maxDepth) {
            reasons.push(`${method} ${recipe.id}: max depth`);
            continue;
          }
          if (method === "craft") {
            const ineligible = recipeEligible(recipe as Recipe);
            if (ineligible) {
              reasons.push(`craft ${recipe.id}: ${ineligible}`);
              continue;
            }
          }
          const batches = Math.ceil(remaining / recipe.outputCount);
          const candInv = cloneInventory(baseInv);
          const outcome = emptyOutcome({
            ...node,
            method,
            recipeId: recipe.id,
            currencyCosts: [],
            ingredients: [],
          });
          const nextVisiting = new Set(visiting).add(itemId);
          let feasible = true;
          for (const ingredient of recipe.ingredients) {
            const needed = ingredient.count * batches;
            if (ingredient.kind === "currency") {
              const spend = spendCurrency(
                candInv,
                ingredient.currencyId,
                needed,
              );
              if (spend === null) {
                reasons.push(
                  `${method} ${recipe.id}: unpriced currency ${ingredient.currencyId}`,
                );
                feasible = false;
                break;
              }
              outcome.totalCost = add(outcome.totalCost, spend.cost);
              outcome.node.currencyCosts.push({
                currencyId: ingredient.currencyId,
                amount: rationalFromInt(needed),
              });
              if (spend.spentBeyondOwned.numerator !== 0n) {
                outcome.currencySpent.set(
                  ingredient.currencyId,
                  add(
                    outcome.currencySpent.get(ingredient.currencyId) ??
                      RATIONAL_ZERO,
                    spend.spentBeyondOwned,
                  ),
                );
              }
            } else {
              const part = solveQty(
                ingredient.itemId,
                needed,
                candInv,
                nextVisiting,
                depth + 1,
              );
              if (!part.feasible) {
                reasons.push(
                  `${method} ${recipe.id}: ingredient ${ingredient.itemId} unavailable`,
                );
                feasible = false;
                break;
              }
              // solveQty mutated candInv only through its own winner commit
              // path below; ingredient inventory changes arrive via part.
              mergeInto(outcome, part);
              outcome.node.ingredients.push(part.node);
              // solveQty committed its winner inventory into candInv.
            }
          }
          if (!feasible) continue;
          outcome.crafts.push({
            recipeId: recipe.id,
            method,
            outputItemId: itemId,
            batches,
            produced: batches * recipe.outputCount,
            surplus: batches * recipe.outputCount - remaining,
          });
          candidates.push(finish(outcome, candInv));
        }
      };
      if (opts.allowCraft)
        tryQtyRecipes(recipesByOutput.get(itemId) ?? [], "craft");
      if (opts.allowForge)
        tryQtyRecipes(forgeByOutput.get(itemId) ?? [], "forge");
    }

    if (candidates.length === 0) {
      const outcome = emptyOutcome({
        ...node,
        reason: reasons.join("; ") || "no acquisition method",
      });
      outcome.reasons = reasons;
      return outcome;
    }
    candidates.sort((a, b) => {
      const byCost = compare(a.outcome.totalCost, b.outcome.totalCost);
      if (byCost !== 0) return byCost;
      const ma = a.outcome.node.method;
      const mb = b.outcome.node.method;
      const pa = ma === "unavailable" ? 99 : METHOD_PRIORITY[ma];
      const pb = mb === "unavailable" ? 99 : METHOD_PRIORITY[mb];
      if (pa !== pb) return pa - pb;
      return (a.outcome.node.recipeId ?? 0) - (b.outcome.node.recipeId ?? 0);
    });
    const winner = candidates[0] as Candidate;
    // Commit the winner's inventory into the caller's inventory.
    inv.items = winner.inv.items;
    inv.currencies = winner.inv.currencies;
    return winner.outcome;
  }

  function freshInventory(): Inventory {
    return {
      items: new Map(user?.ownedItems ?? []),
      currencies: new Map(user?.ownedCurrencies ?? []),
    };
  }

  function solveQuantityTarget(
    itemId: ItemId,
    quantity: number,
    inv: Inventory,
  ): QuantityResult {
    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      throw new RangeError(
        `quantity must be a non-negative integer: ${quantity}`,
      );
    }
    const outcome = solveQty(itemId, quantity, inv, new Set(), 0);
    // Aggregate shopping list by item+price.
    const shopping = new Map<string, ShoppingEntry>();
    for (const entry of outcome.shopping) {
      const key = `${entry.itemId}@${entry.unitPrice}`;
      const existing = shopping.get(key);
      if (existing) {
        existing.quantity += entry.quantity;
        existing.totalCost += entry.totalCost;
      } else {
        shopping.set(key, { ...entry });
      }
    }
    return {
      itemId,
      quantity,
      feasible: outcome.feasible,
      totalCost: outcome.feasible ? outcome.totalCost : null,
      breakdown: outcome.node,
      shoppingList: [...shopping.values()].sort((a, b) => a.itemId - b.itemId),
      vendorPurchases: outcome.vendorPurchases,
      crafts: outcome.crafts,
      ownedUsed: [...outcome.ownedUsed.entries()]
        .map(([id, n]) => ({ itemId: id, quantity: n }))
        .sort((a, b) => a.itemId - b.itemId),
      currencySpent: [...outcome.currencySpent.entries()]
        .map(([currencyId, amount]) => ({ currencyId, amount }))
        .sort((a, b) => a.currencyId.localeCompare(b.currencyId)),
      reasons: outcome.reasons,
    };
  }

  return {
    unitCost(itemId) {
      return solveUnit(itemId, new Set(), 0).result;
    },
    solveAll(itemIds) {
      const out = new Map<ItemId, UnitCostResult>();
      for (const id of itemIds) out.set(id, solveUnit(id, new Set(), 0).result);
      return out;
    },
    quantity(itemId, quantity) {
      return solveQuantityTarget(itemId, quantity, freshInventory());
    },
    quantityMany(targets) {
      const inv = freshInventory();
      return targets.map((target) =>
        solveQuantityTarget(target.itemId, target.quantity, inv),
      );
    },
  };
}

/** One-shot convenience wrappers (prefer createSolver for repeated use). */
export function solveUnitCost(
  catalog: Catalog,
  itemId: ItemId,
  user?: UserContext,
  options?: SolverOptions,
): UnitCostResult {
  return createSolver(catalog, user, options).unitCost(itemId);
}

export function solveQuantity(
  catalog: Catalog,
  itemId: ItemId,
  quantity: number,
  user?: UserContext,
  options?: SolverOptions,
): QuantityResult {
  return createSolver(catalog, user, options).quantity(itemId, quantity);
}
