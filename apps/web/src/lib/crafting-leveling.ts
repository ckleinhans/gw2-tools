/**
 * Crafting leveling guide, pure planning logic.
 *
 * Recipes and prices come from the official GW2 API catalog already
 * synced into the database. The API does not publish crafting XP, so
 * rating gain uses the community-documented formula (GW2 Wiki,
 * "Crafting experience"): gain in rating points is approximately
 * multiplier * (1 - (rating - minRating) / span), with refinement
 * 0.3/25, parts 0.6/25, finished items 1.4/40, exotic equipment
 * 1.85/250. Bonuses are additive: discovery +125% (documented range
 * 100-150%), masterwork output +100%, rare output +225%.
 *
 * Pricing basis is the same in both modes, matching how community
 * guides quote an initial cost: ingredients at the lowest sell
 * listing (instant buy; vendor coin price when that is cheaper),
 * resale credited at the highest buy order after the 15% Trading
 * Post fees. Two liquidity guards keep that honest at volume:
 * resale credit for a craft is capped at 90% of its ingredient
 * cost, and credit for an item stops once the plan has produced
 * more of it than there are buy orders. A recipe whose output
 * happens to resell above ingredient cost therefore never looks
 * like free, infinite progress.
 *
 * The planner simulates craft by craft with an inventory. When an
 * ingredient is cheaper to craft than to buy (in fast mode, much
 * cheaper, so sub-parts are usually bought), it crafts the
 * intermediate first and reuses it, gaining that rating too,
 * instead of buying every component at list price. Recipes learned
 * from an item (recipe sheets) are only used when the account has
 * actually unlocked them; assuming them is how bulk armor boxes
 * and other sheet recipes used to dominate the plan.
 *
 * Objectives: both modes minimize net cost per rating point, with
 * small penalties for gross capital tied up and for craft count,
 * so resale churn and refinement grinding do not win by looking
 * free. "fast" additionally buys sub-parts unless crafting them is
 * much cheaper, so it takes fewer crafts at a slightly higher
 * cost; "cheap" crafts any sub-part that beats buying it. Crafts
 * whose XP has
 * decayed below a quarter of their fresh value are never chosen:
 * gain approaches zero asymptotically at a span edge, and grinding
 * that tail is never a real guide step.
 */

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

export type LevelingMode = "cheap" | "fast";

export interface LevelingRecipe {
  recipeId: number;
  type: string;
  minRating: number;
  outputItemId: number;
  outputName: string;
  outputCount: number;
  requiresUnlock: boolean;
  /** Learned through the discovery pane (not auto-learned/sheet). */
  discoverable?: boolean | undefined;
  outputRarity?: string | null | undefined;
  /** Display only: output icon for ItemLink formatting. */
  outputIcon?: string | null | undefined;
  ingredients: {
    itemId: number;
    name: string;
    count: number;
    /** Display only: icon/rarity for ItemLink formatting. */
    icon?: string | null | undefined;
    rarity?: string | null | undefined;
    /** Sell-listing price (instant buy). */
    buyPrice: number | null;
    /** Highest buy order, kept for display/diagnostics. */
    buyOrderPrice?: number | null | undefined;
    /** Vendor coin price per unit, when a vendor sells it. */
    vendorPrice?: number | null | undefined;
  }[];
  /** Coin-currency ingredient cost in copper, if any. */
  extraCostCopper?: number | undefined;
  /** True when a non-coin currency ingredient cannot be priced. */
  hasUnpricedIngredient?: boolean | undefined;
  /** Sell listing of the output. */
  outputSellPrice: number | null;
  /** Highest buy order for the output, for resale credit. */
  outputBuyPrice?: number | null | undefined;
  /** Number of buy orders for the output, for liquidity capping. */
  outputBuyQuantity?: number | null | undefined;
}

export interface LevelingStep {
  fromRating: number;
  toRating: number;
  recipe: LevelingRecipe;
  crafts: number;
  /** True when these crafts are first-time discoveries. */
  discovery: boolean;
  /** Estimated average rating gain per craft in this step. */
  gainPerCraft: number;
  /** Shopping cost attributed to this step (raw materials bought). */
  grossCost: number;
  /** Resale credit for outputs left over, after TP fees. */
  resaleCredit: number;
  netCost: number;
  missing: { itemId: number; name: string; count: number; cost: number }[];
}

export interface LevelingPlan {
  steps: LevelingStep[];
  /** Initial cost: everything on the shopping list. */
  totalGrossCost: number;
  /** Expected recovery: resale credit after TP fees. */
  totalResaleCredit: number;
  /** Final cost: initial cost minus expected recovery. */
  totalNetCost: number;
  totalCrafts: number;
  /** Rating the plan actually reaches (may fall short of target). */
  reachedRating: number;
  shoppingList: {
    itemId: number;
    name: string;
    count: number;
    cost: number;
    icon?: string | null | undefined;
    rarity?: string | null | undefined;
  }[];
  sellList: {
    itemId: number;
    name: string;
    count: number;
    credit: number;
    icon?: string | null | undefined;
    rarity?: string | null | undefined;
  }[];
}

const REFINEMENT = new Set([
  "Refinement",
  "RefinementEctoplasm",
  "RefinementObsidian",
]);
/** Types that are never a leveling step in their own right. */
const EXCLUDED_CANDIDATE_TYPES = new Set([
  "Backpack",
  "Bulk",
  "GuildConsumable",
  "GuildConsumableWvw",
  "GuildDecoration",
  "LegendaryComponent",
]);
const COMPONENT = new Set([
  "Component",
  "Inscription",
  "Insignia",
  "GuildDecoration",
]);

function spanOf(recipe: Pick<LevelingRecipe, "type" | "outputRarity">): number {
  if (REFINEMENT.has(recipe.type) || COMPONENT.has(recipe.type)) return 25;
  if (recipe.outputRarity === "Exotic") return 250;
  return 40;
}

/**
 * Estimated rating points per craft, from the documented CXP
 * formula. `discovery` applies the first-time discovery bonus.
 * Gain is exactly zero outside the recipe's span.
 */
export function estimatedGain(
  recipe: Pick<LevelingRecipe, "type" | "minRating" | "outputRarity">,
  rating: number,
  discovery = false,
): number {
  const over = rating - recipe.minRating;
  if (over < 0) return 0;
  let multiplier: number;
  if (REFINEMENT.has(recipe.type)) multiplier = 0.3;
  else if (COMPONENT.has(recipe.type)) multiplier = 0.6;
  else if (recipe.outputRarity === "Exotic") multiplier = 1.85;
  else multiplier = 1.4;
  const span = spanOf(recipe);
  if (over >= span) return 0;
  let bonus = 0;
  if (discovery) bonus += 1.25;
  if (recipe.outputRarity === "Masterwork") bonus += 1;
  if (recipe.outputRarity === "Rare") bonus += 2.25;
  return multiplier * (1 - over / span) * (1 + bonus);
}

/** Fraction of fresh XP remaining; 1 at minRating, 0 at span edge. */
function decayFactor(recipe: LevelingRecipe, rating: number): number {
  return 1 - (rating - recipe.minRating) / spanOf(recipe);
}

const MAX_CRAFTS = 10_000;
const MIN_DECAY = 0.25;
const RESALE_CAP_FRACTION = 0.9;

interface Econ {
  /** Effective ingredient cost per craft (craft-or-buy per part). */
  gross: number;
  /** Resale credit per craft after fees and the liquidity cap. */
  resale: number;
  net: number;
}

export function planLeveling(
  recipes: readonly LevelingRecipe[],
  options: {
    mode: LevelingMode;
    startRating: number;
    targetRating: number;
    owned?: ReadonlyMap<number, number> | undefined;
    unlockedRecipeIds?: ReadonlySet<number> | undefined;
  },
): LevelingPlan {
  const unlocked = options.unlockedRecipeIds ?? new Set<number>();
  const eligible = recipes.filter(
    (r) =>
      r.ingredients.length > 0 &&
      !r.hasUnpricedIngredient &&
      (!r.requiresUnlock || unlocked.has(r.recipeId)),
  );
  const byOutput = new Map<number, LevelingRecipe[]>();
  for (const r of eligible) {
    const list = byOutput.get(r.outputItemId) ?? [];
    list.push(r);
    byOutput.set(r.outputItemId, list);
  }

  const buyUnitPrice = (
    ing: LevelingRecipe["ingredients"][number],
  ): number | null => {
    const prices = [ing.buyPrice, ing.vendorPrice].filter(
      (p): p is number => p !== null && p !== undefined,
    );
    return prices.length ? Math.min(...prices) : null;
  };

  // Effective unit cost of an item: buy it, or craft it from
  // effective-cost ingredients, whichever is cheaper. In fast mode
  // crafting a sub-part must be much cheaper to be worth the extra
  // crafts. Memoized; cycles fall back to the buy price.
  // Cheapest buy price per item, for the shopping list.
  const buyPriceOf = new Map<number, number>();
  const nameOf = new Map<number, string>();
  // Display metadata only; never feeds the planner economics.
  const iconOf = new Map<number, string | null | undefined>();
  const rarityOf = new Map<number, string | null | undefined>();
  for (const recipe of eligible) {
    nameOf.set(recipe.outputItemId, recipe.outputName);
    if (recipe.outputIcon) iconOf.set(recipe.outputItemId, recipe.outputIcon);
    if (recipe.outputRarity)
      rarityOf.set(recipe.outputItemId, recipe.outputRarity);
    for (const ing of recipe.ingredients) {
      nameOf.set(ing.itemId, ing.name);
      if (ing.icon && !iconOf.has(ing.itemId)) iconOf.set(ing.itemId, ing.icon);
      if (ing.rarity && !rarityOf.has(ing.itemId))
        rarityOf.set(ing.itemId, ing.rarity);
      const p = buyUnitPrice(ing);
      if (p !== null && p < (buyPriceOf.get(ing.itemId) ?? Infinity))
        buyPriceOf.set(ing.itemId, p);
    }
  }

  const craftThreshold = options.mode === "fast" ? 0.7 : 1;
  const unitCostMemo = new Map<number, number | null>();
  const unitCost = (itemId: number, seen: Set<number>): number | null => {
    if (unitCostMemo.has(itemId) && seen.size === 0)
      return unitCostMemo.get(itemId) ?? null;
    if (seen.has(itemId)) return null;
    seen.add(itemId);
    let best: number | null = buyPriceOf.get(itemId) ?? null;
    for (const recipe of byOutput.get(itemId) ?? []) {
      let cost = recipe.extraCostCopper ?? 0;
      let ok = true;
      for (const ing of recipe.ingredients) {
        const c = unitCost(ing.itemId, seen);
        if (c === null) {
          ok = false;
          break;
        }
        cost += ing.count * c;
      }
      if (ok) {
        const perUnit = cost / Math.max(1, recipe.outputCount);
        if (best === null || perUnit < best * craftThreshold) best = perUnit;
      }
    }
    seen.delete(itemId);
    if (seen.size === 0) unitCostMemo.set(itemId, best);
    return best;
  };
  // Which recipe to craft an intermediate with, if crafting beats
  // buying under the mode threshold. Chosen once per item.
  const intermediateRecipe = new Map<number, LevelingRecipe | null>();
  const pickIntermediate = (itemId: number): LevelingRecipe | null => {
    if (intermediateRecipe.has(itemId))
      return intermediateRecipe.get(itemId) ?? null;
    let best: LevelingRecipe | null = null;
    let bestCost = Infinity;
    for (const recipe of byOutput.get(itemId) ?? []) {
      let cost = recipe.extraCostCopper ?? 0;
      let ok = true;
      for (const ing of recipe.ingredients) {
        const c = unitCost(ing.itemId, new Set());
        if (c === null) {
          ok = false;
          break;
        }
        cost += ing.count * c;
      }
      if (!ok) continue;
      const perUnit = cost / Math.max(1, recipe.outputCount);
      if (perUnit < bestCost) {
        bestCost = perUnit;
        best = recipe;
      }
    }
    const buy = buyPriceOf.get(itemId);
    const use =
      best !== null && (buy === undefined || bestCost < buy * craftThreshold)
        ? best
        : null;
    intermediateRecipe.set(itemId, use);
    return use;
  };

  const usable = eligible.filter((r) =>
    r.ingredients.every((i) => unitCost(i.itemId, new Set()) !== null),
  );

  // Per-recipe economics, independent of rating.
  const econ = new Map<number, Econ>();
  for (const recipe of usable) {
    let gross = recipe.extraCostCopper ?? 0;
    for (const ing of recipe.ingredients)
      gross += ing.count * (unitCost(ing.itemId, new Set()) ?? 0);
    const resaleRaw = Math.floor(
      (recipe.outputBuyPrice ?? 0) * recipe.outputCount * 0.85,
    );
    const resale = Math.min(resaleRaw, Math.floor(gross * RESALE_CAP_FRACTION));
    econ.set(recipe.recipeId, { gross, resale, net: gross - resale });
  }

  // Intermediate crafts needed for one craft of a recipe, and the
  // rating they grant at the current rating. This must be evaluated
  // at the current rating: a long intermediate chain (backpacks are
  // the classic case) grants nothing once its early links are grey,
  // however good it looked at its own minimum rating.
  const subStatsMemo = new Map<string, { crafts: number; gain: number }>();
  const subStats = (
    recipe: LevelingRecipe,
    rating: number,
    depth: number,
  ): { crafts: number; gain: number } => {
    const key = `${recipe.recipeId}:${Math.floor(rating / 25)}:${depth}`;
    const cached = subStatsMemo.get(key);
    if (cached) return cached;
    let crafts = 0;
    let gain = 0;
    if (depth < 4) {
      for (const ing of recipe.ingredients) {
        const sub = pickIntermediate(ing.itemId);
        if (!sub || sub.recipeId === recipe.recipeId) continue;
        if (sub.minRating > rating) continue;
        const batches = Math.ceil(ing.count / Math.max(1, sub.outputCount));
        const nested = subStats(sub, rating, depth + 1);
        crafts += batches * (1 + nested.crafts);
        gain += batches * (estimatedGain(sub, rating) + nested.gain);
      }
    }
    const result = { crafts, gain };
    subStatsMemo.set(key, result);
    return result;
  };

  const discovered = new Set<number>(unlocked);
  const inventory = new Map<number, number>(options.owned ?? []);
  // Crafted outputs still on hand at the end are what gets sold.
  const craftedOnHand = new Map<number, number>();
  const shopping = new Map<
    number,
    { itemId: number; name: string; count: number; cost: number }
  >();
  interface Group {
    band: number;
    recipe: LevelingRecipe;
    discovery: boolean;
    crafts: number;
    gain: number;
    grossCost: number;
    missing: Map<
      number,
      { itemId: number; name: string; count: number; cost: number }
    >;
    seq: number;
  }
  const groups = new Map<string, Group>();
  let seq = 0;
  let rating = options.startRating;
  let totalCrafts = 0;

  const recordCraft = (
    recipe: LevelingRecipe,
    discovery: boolean,
    gain: number,
    bought: { itemId: number; name: string; count: number; cost: number }[],
  ) => {
    const band = Math.floor(rating / 25) * 25;
    const key = `${band}:${recipe.recipeId}:${discovery ? 1 : 0}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        band,
        recipe,
        discovery,
        crafts: 0,
        gain: 0,
        grossCost: 0,
        missing: new Map(),
        seq: seq++,
      };
      groups.set(key, group);
    }
    group.crafts += 1;
    group.gain += gain;
    for (const b of bought) {
      group.grossCost += b.cost;
      const entry = group.missing.get(b.itemId) ?? {
        itemId: b.itemId,
        name: b.name,
        count: 0,
        cost: 0,
      };
      entry.count += b.count;
      entry.cost += b.cost;
      group.missing.set(b.itemId, entry);
    }
  };

  // Craft one batch of a recipe: acquire ingredients (inventory,
  // then crafted intermediates, then shopping), apply gain.
  const craftOnce = (recipe: LevelingRecipe, depth: number): boolean => {
    if (totalCrafts >= MAX_CRAFTS) return false;
    const bought: {
      itemId: number;
      name: string;
      count: number;
      cost: number;
    }[] = [];
    if (recipe.extraCostCopper) {
      bought.push({
        itemId: -1,
        name: "Coin (vendor/currency ingredient)",
        count: 1,
        cost: recipe.extraCostCopper,
      });
      const entry = shopping.get(-1) ?? {
        itemId: -1,
        name: "Coin (vendor/currency ingredient)",
        count: 0,
        cost: 0,
      };
      entry.count += 1;
      entry.cost += recipe.extraCostCopper;
      shopping.set(-1, entry);
    }
    for (const ing of recipe.ingredients) {
      let need = ing.count;
      const have = Math.min(inventory.get(ing.itemId) ?? 0, need);
      if (have > 0) {
        inventory.set(ing.itemId, (inventory.get(ing.itemId) ?? 0) - have);
        const crafted = craftedOnHand.get(ing.itemId) ?? 0;
        craftedOnHand.set(ing.itemId, Math.max(0, crafted - have));
        need -= have;
      }
      while (need > 0) {
        const sub = depth < 4 ? pickIntermediate(ing.itemId) : null;
        if (
          sub &&
          sub.minRating <= rating &&
          sub.recipeId !== recipe.recipeId
        ) {
          if (!craftOnce(sub, depth + 1)) return false;
          const produced = Math.min(inventory.get(ing.itemId) ?? 0, need);
          inventory.set(
            ing.itemId,
            (inventory.get(ing.itemId) ?? 0) - produced,
          );
          const crafted = craftedOnHand.get(ing.itemId) ?? 0;
          craftedOnHand.set(ing.itemId, Math.max(0, crafted - produced));
          need -= produced;
          if (produced === 0) break;
        } else {
          const price = buyPriceOf.get(ing.itemId);
          if (price === undefined) return false;
          const cost = need * price;
          bought.push({
            itemId: ing.itemId,
            name: ing.name,
            count: need,
            cost,
          });
          const entry = shopping.get(ing.itemId) ?? {
            itemId: ing.itemId,
            name: ing.name,
            count: 0,
            cost: 0,
          };
          entry.count += need;
          entry.cost += cost;
          shopping.set(ing.itemId, entry);
          need = 0;
        }
      }
    }
    const discovery =
      recipe.discoverable === true && !discovered.has(recipe.recipeId);
    if (discovery) discovered.add(recipe.recipeId);
    const gain = estimatedGain(recipe, rating, discovery);
    recordCraft(recipe, discovery, gain, bought);
    totalCrafts += 1;
    rating += gain;
    inventory.set(
      recipe.outputItemId,
      (inventory.get(recipe.outputItemId) ?? 0) + recipe.outputCount,
    );
    craftedOnHand.set(
      recipe.outputItemId,
      (craftedOnHand.get(recipe.outputItemId) ?? 0) + recipe.outputCount,
    );
    return true;
  };

  while (rating < options.targetRating && totalCrafts < MAX_CRAFTS) {
    interface Candidate {
      recipe: LevelingRecipe;
      discovery: boolean;
      gain: number;
      gainPerCraft: number;
      score: number;
    }
    const candidates: Candidate[] = [];
    for (const recipe of usable) {
      if (EXCLUDED_CANDIDATE_TYPES.has(recipe.type)) continue;
      if (recipe.minRating > rating) continue;
      if (decayFactor(recipe, rating) < MIN_DECAY) continue;
      // Every ingredient must be buyable now or craftable now.
      const feasible = recipe.ingredients.every((ing) => {
        if (buyPriceOf.has(ing.itemId)) return true;
        const sub = pickIntermediate(ing.itemId);
        return sub !== null && sub.minRating <= rating;
      });
      if (!feasible) continue;
      const e = econ.get(recipe.recipeId)!;
      const discovery =
        recipe.discoverable === true && !discovered.has(recipe.recipeId);
      const sub = subStats(recipe, rating, 0);
      const gain = estimatedGain(recipe, rating, discovery) + sub.gain;
      if (gain <= 0) continue;
      candidates.push({
        recipe,
        discovery,
        gain,
        gainPerCraft: gain / (1 + sub.crafts),
        score: (e.net + 0.3 * e.gross + 5 * (1 + sub.crafts)) / gain,
      });
    }
    if (candidates.length === 0) break;
    candidates.sort(
      (a, b) => a.score - b.score || b.gainPerCraft - a.gainPerCraft,
    );
    const chosen = candidates[0]!;
    if (!craftOnce(chosen.recipe, 0)) break;
  }

  // Resale: leftover crafted outputs, credited at buy order after
  // fees, capped per item by the number of buy orders and in total
  // by the liquidity cap on gross cost.
  const totalGrossCost = [...shopping.values()].reduce((s, r) => s + r.cost, 0);
  const recipeByOutput = new Map<number, LevelingRecipe>();
  for (const r of usable) {
    const prev = recipeByOutput.get(r.outputItemId);
    if (!prev || (r.outputBuyPrice ?? 0) > (prev.outputBuyPrice ?? 0))
      recipeByOutput.set(r.outputItemId, r);
  }
  const sellList: LevelingPlan["sellList"] = [];
  let totalResaleCredit = 0;
  for (const [itemId, count] of craftedOnHand) {
    if (count <= 0) continue;
    const recipe = recipeByOutput.get(itemId);
    const buyPrice = recipe?.outputBuyPrice ?? 0;
    const buyQty = recipe?.outputBuyQuantity ?? null;
    const creditable = buyQty === null ? count : Math.min(count, buyQty);
    const credit = Math.floor(creditable * buyPrice * 0.85);
    if (credit <= 0) continue;
    sellList.push({
      itemId,
      name: nameOf.get(itemId) ?? `Item ${itemId}`,
      count,
      credit,
    });
    totalResaleCredit += credit;
  }
  const resaleCap = Math.floor(totalGrossCost * RESALE_CAP_FRACTION);
  if (totalResaleCredit > resaleCap && totalResaleCredit > 0) {
    const scale = resaleCap / totalResaleCredit;
    totalResaleCredit = 0;
    for (const row of sellList) {
      row.credit = Math.floor(row.credit * scale);
      totalResaleCredit += row.credit;
    }
  }
  sellList.sort((a, b) => b.credit - a.credit);

  // Attribute resale credit to steps in proportion to their
  // estimated per-craft resale, so step net costs sum to the total.
  const ordered = [...groups.values()].sort((a, b) => a.seq - b.seq);
  const estimatedResale = ordered.map(
    (g) => (econ.get(g.recipe.recipeId)?.resale ?? 0) * g.crafts,
  );
  const estimatedTotal = estimatedResale.reduce((s, x) => s + x, 0);
  let attributed = 0;
  const steps: LevelingStep[] = ordered.map((group, i) => {
    let resaleCredit =
      estimatedTotal > 0
        ? Math.floor((totalResaleCredit * estimatedResale[i]!) / estimatedTotal)
        : 0;
    if (i === ordered.length - 1) resaleCredit = totalResaleCredit - attributed;
    attributed += resaleCredit;
    return {
      fromRating: group.band,
      toRating: Math.min(group.band + 25, options.targetRating),
      recipe: group.recipe,
      crafts: group.crafts,
      discovery: group.discovery,
      gainPerCraft: Math.round((group.gain / group.crafts) * 100) / 100,
      grossCost: group.grossCost,
      resaleCredit,
      netCost: group.grossCost - resaleCredit,
      missing: [...group.missing.values()],
    };
  });

  return {
    steps,
    totalGrossCost,
    totalResaleCredit,
    totalNetCost: totalGrossCost - totalResaleCredit,
    totalCrafts,
    reachedRating: Math.min(rating, options.targetRating),
    shoppingList: [...shopping.values()]
      .sort((a, b) => b.cost - a.cost)
      .map((row) => ({
        ...row,
        icon: iconOf.get(row.itemId),
        rarity: rarityOf.get(row.itemId),
      })),
    sellList: sellList.map((row) => ({
      ...row,
      icon: iconOf.get(row.itemId),
      rarity: rarityOf.get(row.itemId),
    })),
  };
}
