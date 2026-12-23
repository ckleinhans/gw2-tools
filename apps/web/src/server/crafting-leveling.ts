import {
  currencies,
  items,
  pricesCurrent,
  recipeIngredients,
  recipes,
  vendorOffers,
  type Db,
} from "@gw2-tools/db";
import { inArray } from "drizzle-orm";

import {
  DISCIPLINES,
  planLeveling,
  type LevelingMode,
  type LevelingPlan,
  type LevelingRecipe,
} from "@/lib/crafting-leveling";
import { defaultAccountDeps, getAccountContext } from "@/server/account";
import type { AccountSession } from "@/server/account-session";

/**
 * Crafting leveling guide, server side. Recipes/prices are the
 * official GW2 API catalog synced into the database (official API
 * first; no community site is scraped — gw2crafts is only linked).
 * When an account session is connected, the existing scoped subtoken
 * personalizes the plan: current discipline rating from characters,
 * owned materials/bank/shared/bags, and unlocked recipes. Account
 * data is used in memory for this request and never persisted.
 */

export interface LevelingData {
  discipline: string;
  mode: LevelingMode;
  startRating: number;
  targetRating: number;
  plan: LevelingPlan;
  account: {
    connected: boolean;
    accountName: string | null;
    personalized: boolean;
  };
  warnings: string[];
  /** Coin currency icon, for formatting the coin shopping row. */
  coinIcon: string | null;
  /** Karma currency icon, for formatting the karma shopping row. */
  karmaIcon: string | null;
}

export async function getCraftingLeveling(
  db: Db | null,
  session: AccountSession | null,
  params: {
    discipline: string;
    mode: LevelingMode;
    start?: number | undefined;
    target?: number | undefined;
  },
): Promise<LevelingData> {
  const discipline = (DISCIPLINES as readonly string[]).includes(
    params.discipline,
  )
    ? params.discipline
    : "Armorsmith";
  const warnings: string[] = [];
  let owned: Map<number, number> | undefined;
  let unlocked: Set<number> | undefined;
  let accountRating: number | undefined;
  let accountName: string | null = null;
  if (session) {
    try {
      const ctx = await getAccountContext(session, defaultAccountDeps());
      accountName = ctx.overview.accountName;
      owned = ctx.ownedItems;
      unlocked = ctx.unlockedRecipeIds;
      accountRating = ctx.disciplines?.get(discipline);
      if (accountRating === undefined)
        warnings.push(
          "Character crafting levels were not available (characters permission), so the start rating below is manual.",
        );
      if (!unlocked)
        warnings.push(
          "Unlocked recipes were not available (unlocks permission), so learned-from-item recipes are included.",
        );
    } catch {
      warnings.push(
        "Your account could not be loaded, so this plan is not personalized.",
      );
    }
  }
  const startRating = params.start ?? accountRating ?? 0;
  const targetRating =
    params.target ??
    (discipline === "Chef" ||
    discipline === "Jeweler" ||
    discipline === "Scribe"
      ? 400
      : 500);

  if (discipline === "Scribe")
    warnings.push(
      "Scribe needs a guild hall with the workshop and scribing station unlocked. Most steps are guild decorations and schematics: many recipes need guild unlocks (joining a guild that already has them works), finished decorations go to guild storage instead of your bags, and reusing decorations needs the use-placeable and edit-assembly-queue permissions. This plan assumes those unlocks are available.",
    );
  const catalog: LevelingRecipe[] = [];
  let coinIcon: string | null = null;
  let karmaIcon: string | null = null;
  if (db) {
    const [
      recipeRows,
      ingredientRows,
      itemRows,
      priceRows,
      vendorRows,
      currencyRows,
    ] = await Promise.all([
      db.select().from(recipes),
      db.select().from(recipeIngredients),
      db
        .select({
          id: items.id,
          name: items.name,
          rarity: items.rarity,
          icon: items.icon,
        })
        .from(items),
      db.select().from(pricesCurrent),
      // Vendor prices for ingredients with no Trading Post listing
      // (spools of thread, bottles, scribing supplies) and karma
      // vendor ingredients (Chef heart-vendor produce and bulk
      // herbs, priced at 0 gold with the karma total reported).
      db
        .select()
        .from(vendorOffers)
        .where(inArray(vendorOffers.currencyId, ["coin", "karma"])),
      db
        .select({ id: currencies.id, icon: currencies.icon })
        .from(currencies)
        .where(inArray(currencies.id, ["coin", "karma"])),
    ]);
    coinIcon = currencyRows.find((row) => row.id === "coin")?.icon ?? null;
    karmaIcon = currencyRows.find((row) => row.id === "karma")?.icon ?? null;
    const vendorPrice = new Map<number, number>();
    const vendorKarma = new Map<number, number>();
    for (const offer of vendorRows) {
      const perUnit = offer.costAmount / Math.max(1, offer.quantity);
      if (offer.currencyId === "karma") {
        if (perUnit < (vendorKarma.get(offer.itemId) ?? Infinity))
          vendorKarma.set(offer.itemId, perUnit);
      } else if (perUnit < (vendorPrice.get(offer.itemId) ?? Infinity)) {
        vendorPrice.set(offer.itemId, perUnit);
      }
    }
    const itemName = new Map(itemRows.map((i) => [i.id, i.name]));
    const itemRarity = new Map(itemRows.map((i) => [i.id, i.rarity]));
    const itemIcon = new Map(itemRows.map((i) => [i.id, i.icon]));
    const price = new Map(priceRows.map((p) => [p.itemId, p]));
    const ings = new Map<number, LevelingRecipe["ingredients"]>();
    const extraCost = new Map<number, number>();
    const unpriced = new Set<number>();
    for (const ing of ingredientRows) {
      if (ing.itemId === null) {
        // Coin ingredients are copper; any other currency cannot be
        // priced in gold, so the recipe is not a leveling step.
        if (ing.currencyId === "coin")
          extraCost.set(
            ing.recipeId,
            (extraCost.get(ing.recipeId) ?? 0) + ing.count,
          );
        else unpriced.add(ing.recipeId);
        continue;
      }
      const list = ings.get(ing.recipeId) ?? [];
      list.push({
        itemId: ing.itemId,
        name: itemName.get(ing.itemId) ?? `Item ${ing.itemId}`,
        count: ing.count,
        icon: itemIcon.get(ing.itemId) ?? null,
        rarity: itemRarity.get(ing.itemId) ?? null,
        buyPrice: price.get(ing.itemId)?.sellPrice ?? null,
        buyOrderPrice: price.get(ing.itemId)?.buyPrice ?? null,
        // Aggregate quantities only; order-book depth near the top
        // price is not stored, so the planner proxies/haircuts it.
        sellQuantity: price.get(ing.itemId)?.sellQuantity ?? null,
        // A karma vendor source wins on gold cost (0) when present;
        // the planner reports the karma total separately.
        vendorPrice: vendorKarma.has(ing.itemId)
          ? 0
          : (vendorPrice.get(ing.itemId) ?? null),
        vendorKarma: vendorKarma.get(ing.itemId) ?? null,
      });
      ings.set(ing.recipeId, list);
    }
    for (const r of recipeRows) {
      if (!r.disciplines.includes(discipline)) continue;
      catalog.push({
        recipeId: r.id,
        type: r.type,
        minRating: r.minRating,
        outputItemId: r.outputItemId,
        outputName: itemName.get(r.outputItemId) ?? `Item ${r.outputItemId}`,
        outputCount: r.outputCount,
        requiresUnlock: r.flags.includes("LearnedFromItem"),
        discoverable:
          !r.flags.includes("AutoLearned") &&
          !r.flags.includes("LearnedFromItem"),
        outputRarity: itemRarity.get(r.outputItemId) ?? null,
        outputIcon: itemIcon.get(r.outputItemId) ?? null,
        ingredients: ings.get(r.id) ?? [],
        extraCostCopper: extraCost.get(r.id) ?? 0,
        hasUnpricedIngredient: unpriced.has(r.id),
        outputSellPrice: price.get(r.outputItemId)?.sellPrice ?? null,
        outputBuyPrice: price.get(r.outputItemId)?.buyPrice ?? null,
        outputBuyQuantity: price.get(r.outputItemId)?.buyQuantity ?? null,
      });
    }
  } else {
    warnings.push("The recipe catalog is unavailable right now.");
  }

  return {
    discipline,
    mode: params.mode,
    startRating,
    targetRating,
    plan: planLeveling(catalog, {
      mode: params.mode,
      startRating,
      targetRating,
      owned,
      unlockedRecipeIds: unlocked,
    }),
    account: {
      connected: session !== null,
      accountName,
      personalized: owned !== undefined,
    },
    warnings,
    coinIcon,
    karmaIcon,
  };
}
