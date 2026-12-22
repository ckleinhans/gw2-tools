import {
  add,
  createSolver,
  rationalToNumber,
  RATIONAL_ZERO,
  type Catalog,
  type ForgeRecipe as CoreForgeRecipe,
  type Ingredient,
  type PriceMode,
  type PriceQuote,
  type Rational,
  type Recipe as CoreRecipe,
  type VendorOffer as CoreVendorOffer,
} from "@gw2-tools/core";
import {
  currencies,
  forgeIngredients,
  forgeRecipes,
  items,
  pricesCurrent,
  recipeIngredients,
  recipes,
  vendorOffers,
  type Db,
} from "@gw2-tools/db";
import { asc, inArray } from "drizzle-orm";

import type {
  CraftResult,
  CraftStepDto,
  CraftTargetInput,
} from "@/lib/tool-types";
import type { ItemSummary } from "@/lib/types";
import {
  copperDto,
  getComputeMetadata,
  loadItemValues,
} from "@/server/tool-values";

/**
 * Craft-list solving (internal POST /api/craft).
 *
 * Decision: solve server-side over a bounded catalog closure instead
 * of shipping the catalog to the browser. The full catalog is tens of
 * thousands of items with recipes/prices; a client-side solver would
 * need that payload (stale the moment prices move) or a second data
 * API to fetch it. The closure reachable from the requested targets
 * through recipes/forge/vendor ingredients is small, prices are
 * current at request time, and core's quantity solver runs unchanged.
 * Bounds (targets, quantities, closure size, depth) are enforced so
 * anonymous requests stay cheap; hitting the closure cap is reported
 * as `truncated` rather than silently producing partial math.
 *
 * Targets share one owned inventory when account data is applied
 * (core quantityMany: an owned stack consumed by one target is gone
 * for the next), and shopping lists are aggregated. Batch surplus
 * from one target is not credited to another. Within a target, the
 * quantity solver accounts batches and surplus exactly.
 */

export const CRAFT_LIMITS = {
  maxTargets: 25,
  maxQuantityPerTarget: 10_000,
  maxCatalogItems: 6_000,
  maxDepth: 16,
} as const;

function toIngredients(
  rows: readonly {
    itemId: number | null;
    currencyId: string | null;
    count: number;
  }[],
): Ingredient[] | null {
  if (rows.length === 0) return null;
  const ingredients: Ingredient[] = [];
  for (const row of rows) {
    if (!Number.isSafeInteger(row.count) || row.count <= 0) return null;
    if (row.itemId !== null) {
      ingredients.push({ kind: "item", itemId: row.itemId, count: row.count });
    } else if (row.currencyId !== null) {
      ingredients.push({
        kind: "currency",
        currencyId: row.currencyId,
        count: row.count,
      });
    } else {
      return null;
    }
  }
  return ingredients;
}

/** Account data applied to solving (Component 9); see server/account.ts. */
export interface CraftAccountContext {
  ownedItems: ReadonlyMap<number, number>;
  ownedCurrencies: ReadonlyMap<string, number>;
  unlockedRecipeIds?: ReadonlySet<number> | undefined;
  disciplines?: ReadonlyMap<string, number> | undefined;
}

export async function solveCraftList(
  db: Db,
  targets: CraftTargetInput[],
  priceMode: PriceMode,
  account?: CraftAccountContext,
): Promise<CraftResult> {
  const visited = new Set<number>(targets.map((target) => target.itemId));
  let frontier = [...visited];
  let truncated = false;
  const coreRecipes: CoreRecipe[] = [];
  const coreForgeRecipes: CoreForgeRecipe[] = [];
  const coreVendorOffers: CoreVendorOffer[] = [];
  const seenRecipeIds = new Set<number>();
  const seenForgeIds = new Set<number>();

  for (
    let depth = 0;
    depth < CRAFT_LIMITS.maxDepth && frontier.length > 0;
    depth++
  ) {
    const [recipeRows, forgeRows, vendorRows] = await Promise.all([
      db
        .select()
        .from(recipes)
        .where(inArray(recipes.outputItemId, frontier))
        .orderBy(asc(recipes.id)),
      db
        .select()
        .from(forgeRecipes)
        .where(inArray(forgeRecipes.outputItemId, frontier))
        .orderBy(asc(forgeRecipes.id)),
      db
        .select()
        .from(vendorOffers)
        .where(inArray(vendorOffers.itemId, frontier))
        .orderBy(asc(vendorOffers.id)),
    ]);
    const newRecipes = recipeRows.filter((row) => !seenRecipeIds.has(row.id));
    const newForge = forgeRows.filter((row) => !seenForgeIds.has(row.id));
    const [recipeIngredientRows, forgeIngredientRows] = await Promise.all([
      newRecipes.length > 0
        ? db
            .select()
            .from(recipeIngredients)
            .where(
              inArray(
                recipeIngredients.recipeId,
                newRecipes.map((row) => row.id),
              ),
            )
            .orderBy(
              asc(recipeIngredients.recipeId),
              asc(recipeIngredients.position),
            )
        : Promise.resolve([]),
      newForge.length > 0
        ? db
            .select()
            .from(forgeIngredients)
            .where(
              inArray(
                forgeIngredients.forgeRecipeId,
                newForge.map((row) => row.id),
              ),
            )
            .orderBy(
              asc(forgeIngredients.forgeRecipeId),
              asc(forgeIngredients.position),
            )
        : Promise.resolve([]),
    ]);

    const nextFrontier = new Set<number>();
    const collect = (ingredients: Ingredient[]) => {
      for (const ingredient of ingredients) {
        if (ingredient.kind === "item" && !visited.has(ingredient.itemId)) {
          if (visited.size >= CRAFT_LIMITS.maxCatalogItems) {
            truncated = true;
            continue;
          }
          visited.add(ingredient.itemId);
          nextFrontier.add(ingredient.itemId);
        }
      }
    };

    const ingredientsByRecipe = new Map<number, typeof recipeIngredientRows>();
    for (const row of recipeIngredientRows) {
      const list = ingredientsByRecipe.get(row.recipeId) ?? [];
      list.push(row);
      ingredientsByRecipe.set(row.recipeId, list);
    }
    for (const row of newRecipes) {
      seenRecipeIds.add(row.id);
      if (!Number.isSafeInteger(row.outputCount) || row.outputCount <= 0)
        continue;
      const ingredients = toIngredients(ingredientsByRecipe.get(row.id) ?? []);
      if (!ingredients) continue;
      coreRecipes.push({
        id: row.id,
        outputItemId: row.outputItemId,
        outputCount: row.outputCount,
        ingredients,
        disciplines: row.disciplines,
        minRating: row.minRating,
        requiresUnlock: row.flags.includes("LearnedFromItem"),
        timeGated: row.flags.includes("TimeGated"),
      });
      collect(ingredients);
    }

    const ingredientsByForge = new Map<number, typeof forgeIngredientRows>();
    for (const row of forgeIngredientRows) {
      const list = ingredientsByForge.get(row.forgeRecipeId) ?? [];
      list.push(row);
      ingredientsByForge.set(row.forgeRecipeId, list);
    }
    for (const row of newForge) {
      seenForgeIds.add(row.id);
      if (!Number.isSafeInteger(row.outputCount) || row.outputCount <= 0)
        continue;
      const ingredients = toIngredients(ingredientsByForge.get(row.id) ?? []);
      if (!ingredients) continue;
      coreForgeRecipes.push({
        id: row.id,
        outputItemId: row.outputItemId,
        outputCount: row.outputCount,
        ingredients,
      });
      collect(ingredients);
    }

    for (const row of vendorRows) {
      // Mirror worker catalog rules: no currency, no guessing.
      if (row.currencyId === null) continue;
      if (!Number.isSafeInteger(row.costAmount) || row.costAmount < 0) continue;
      if (!Number.isSafeInteger(row.quantity) || row.quantity <= 0) continue;
      coreVendorOffers.push({
        itemId: row.itemId,
        currencyId: row.currencyId,
        costAmount: row.costAmount,
        quantity: row.quantity,
        ...(row.vendorName ? { vendorName: row.vendorName } : {}),
      });
    }

    frontier = [...nextFrontier];
    if (depth === CRAFT_LIMITS.maxDepth - 1 && frontier.length > 0) {
      truncated = true;
    }
  }

  const catalogIds = [...visited];
  const [itemRows, priceRows, metadata, currencyRows] = await Promise.all([
    db.select().from(items).where(inArray(items.id, catalogIds)),
    db
      .select()
      .from(pricesCurrent)
      .where(inArray(pricesCurrent.itemId, catalogIds)),
    getComputeMetadata(db),
    db
      .select({
        id: currencies.id,
        name: currencies.name,
        icon: currencies.icon,
      })
      .from(currencies),
  ]);
  const itemById = new Map(itemRows.map((row) => [row.id, row]));
  const prices = new Map<number, PriceQuote>();
  for (const row of priceRows) {
    const item = itemById.get(row.itemId);
    if (!item?.tradable) continue;
    prices.set(row.itemId, {
      buyPrice: row.buyPrice === null ? null : BigInt(row.buyPrice),
      sellPrice: row.sellPrice === null ? null : BigInt(row.sellPrice),
      buyQuantity: row.buyQuantity,
      sellQuantity: row.sellQuantity,
      vendorValue: BigInt(item.vendorValue),
    });
  }
  for (const item of itemRows) {
    if (item.tradable && !prices.has(item.id)) {
      prices.set(item.id, { vendorValue: BigInt(item.vendorValue) });
    }
  }

  const catalog: Catalog = {
    prices,
    recipes: coreRecipes,
    forgeRecipes: coreForgeRecipes,
    vendorOffers: coreVendorOffers,
  };
  const currencyValues = new Map(
    [...metadata.currencyValues].map(([id, entry]) => [id, entry.value]),
  );
  const solver = createSolver(
    catalog,
    {
      currencyValues,
      ...(account
        ? {
            ownedItems: account.ownedItems,
            ownedCurrencies: account.ownedCurrencies,
            ...(account.unlockedRecipeIds
              ? { unlockedRecipeIds: account.unlockedRecipeIds }
              : {}),
            ...(account.disciplines
              ? { disciplines: account.disciplines }
              : {}),
          }
        : {}),
    },
    { priceMode },
  );

  const shopping = new Map<
    number,
    { quantity: number; unitPrice: number; totalCost: number }
  >();
  const vendorPurchases = new Map<
    string,
    {
      itemId: number;
      quantity: number;
      currencyId: string;
      currencyAmount: number;
      vendorName: string | null;
    }
  >();
  const crafts = new Map<string, CraftStepDto>();
  const currencySpent = new Map<string, Rational>();
  const targetResults: CraftResult["targets"] = [];
  let totalCost = 0;
  let allFeasible = true;

  // One shared owned inventory across targets (no double-counting).
  const quantityResults = solver.quantityMany(targets);
  const ownedUsedTotals = new Map<number, number>();
  for (const [index, target] of targets.entries()) {
    const item = itemById.get(target.itemId);
    const result = quantityResults[index]!; // same length as targets
    for (const used of result.ownedUsed) {
      ownedUsedTotals.set(
        used.itemId,
        (ownedUsedTotals.get(used.itemId) ?? 0) + used.quantity,
      );
    }
    const unit = solver.unitCost(target.itemId);
    const targetCost = copperDto(result.totalCost);
    if (!result.feasible || targetCost === null) allFeasible = false;
    else totalCost += targetCost;
    targetResults.push({
      itemId: target.itemId,
      name: item?.name ?? null,
      icon: item?.icon ?? null,
      rarity: item?.rarity ?? null,
      quantity: target.quantity,
      feasible: result.feasible,
      totalCost: targetCost,
      method: unit.feasible ? unit.method : null,
      reasons: item ? result.reasons : ["item-not-found", ...result.reasons],
    });
    for (const entry of result.shoppingList) {
      const existing = shopping.get(entry.itemId);
      const unitPrice = Number(entry.unitPrice);
      const entryTotal = Number(entry.totalCost);
      if (existing) {
        existing.quantity += entry.quantity;
        existing.totalCost += entryTotal;
      } else {
        shopping.set(entry.itemId, {
          quantity: entry.quantity,
          unitPrice,
          totalCost: entryTotal,
        });
      }
    }
    for (const purchase of result.vendorPurchases) {
      const key = JSON.stringify([
        purchase.itemId,
        purchase.currencyId,
        purchase.vendorName ?? null,
      ]);
      const existing = vendorPurchases.get(key);
      if (existing) {
        existing.quantity += purchase.quantity;
        existing.currencyAmount += purchase.currencyAmount;
      } else {
        vendorPurchases.set(key, {
          itemId: purchase.itemId,
          quantity: purchase.quantity,
          currencyId: purchase.currencyId,
          currencyAmount: purchase.currencyAmount,
          vendorName: purchase.vendorName ?? null,
        });
      }
    }
    for (const step of result.crafts) {
      const key = JSON.stringify([
        step.method,
        step.recipeId,
        step.outputItemId,
      ]);
      const existing = crafts.get(key);
      if (existing) {
        existing.batches += step.batches;
        existing.produced += step.produced;
        existing.surplus += step.surplus;
      } else {
        crafts.set(key, { ...step, outputName: null });
      }
    }
    for (const spent of result.currencySpent) {
      currencySpent.set(
        spent.currencyId,
        add(currencySpent.get(spent.currencyId) ?? RATIONAL_ZERO, spent.amount),
      );
    }
  }

  const resultItemIds = new Set<number>([
    ...ownedUsedTotals.keys(),
    ...shopping.keys(),
    ...[...vendorPurchases.values()].map((purchase) => purchase.itemId),
    ...[...crafts.values()].map((step) => step.outputItemId),
  ]);
  const values = await loadItemValues(db, [...resultItemIds]);
  const currencyNameById = new Map(
    currencyRows.map((row) => [row.id, row.name]),
  );
  const shoppingList = [...shopping.entries()]
    .map(([itemId, entry]) => ({
      itemId,
      name: values.get(itemId)?.name ?? itemById.get(itemId)?.name ?? null,
      icon: values.get(itemId)?.icon ?? itemById.get(itemId)?.icon ?? null,
      rarity:
        values.get(itemId)?.rarity ?? itemById.get(itemId)?.rarity ?? null,
      quantity: entry.quantity,
      unitPrice: entry.unitPrice,
      totalCost: entry.totalCost,
    }))
    .sort((a, b) => b.totalCost - a.totalCost || a.itemId - b.itemId);

  return {
    targets: targetResults,
    shoppingList,
    vendorPurchases: [...vendorPurchases.values()]
      .map((purchase) => ({
        ...purchase,
        name:
          values.get(purchase.itemId)?.name ??
          itemById.get(purchase.itemId)?.name ??
          null,
        icon:
          values.get(purchase.itemId)?.icon ??
          itemById.get(purchase.itemId)?.icon ??
          null,
        rarity:
          values.get(purchase.itemId)?.rarity ??
          itemById.get(purchase.itemId)?.rarity ??
          null,
        currencyName: currencyNameById.get(purchase.currencyId) ?? null,
      }))
      .sort((a, b) => a.itemId - b.itemId),
    crafts: [...crafts.values()]
      .map((step) => ({
        ...step,
        outputName:
          values.get(step.outputItemId)?.name ??
          itemById.get(step.outputItemId)?.name ??
          null,
        outputIcon:
          values.get(step.outputItemId)?.icon ??
          itemById.get(step.outputItemId)?.icon ??
          null,
        outputRarity:
          values.get(step.outputItemId)?.rarity ??
          itemById.get(step.outputItemId)?.rarity ??
          null,
      }))
      .sort(
        (a, b) => a.outputItemId - b.outputItemId || a.recipeId - b.recipeId,
      ),
    currencySpent: [...currencySpent.entries()]
      .map(([currencyId, amount]) => ({
        currencyId,
        currencyName: currencyNameById.get(currencyId) ?? null,
        currencyIcon:
          currencyRows.find((row) => row.id === currencyId)?.icon ?? null,
        amount: rationalToNumber(amount),
      }))
      .sort((a, b) => a.currencyId.localeCompare(b.currencyId)),
    ownedUsed: [...ownedUsedTotals.entries()]
      .map(([itemId, quantity]) => ({
        itemId,
        name: values.get(itemId)?.name ?? itemById.get(itemId)?.name ?? null,
        icon: values.get(itemId)?.icon ?? itemById.get(itemId)?.icon ?? null,
        rarity:
          values.get(itemId)?.rarity ?? itemById.get(itemId)?.rarity ?? null,
        quantity,
      }))
      .sort((a, b) => b.quantity - a.quantity || a.itemId - b.itemId),
    accountApplied: account !== undefined,
    totalCost: allFeasible ? totalCost : null,
    shoppingTotal: shoppingList.reduce(
      (sum, entry) => sum + entry.totalCost,
      0,
    ),
    priceMode,
    catalogSize: visited.size,
    truncated,
  };
}

/** Batch item summaries for hydrating shared craft-list URLs. */
export async function getItemSummaries(
  db: Db | null,
  itemIds: readonly number[],
): Promise<ItemSummary[]> {
  if (!db || itemIds.length === 0) return [];
  const ids = [...new Set(itemIds)];
  const [itemRows, priceRows] = await Promise.all([
    db.select().from(items).where(inArray(items.id, ids)),
    db.select().from(pricesCurrent).where(inArray(pricesCurrent.itemId, ids)),
  ]);
  const priceById = new Map(priceRows.map((row) => [row.itemId, row]));
  const byId = new Map(
    itemRows.map((item) => {
      const price = priceById.get(item.id);
      return [
        item.id,
        {
          id: item.id,
          name: item.name,
          type: item.type,
          rarity: item.rarity,
          level: item.level,
          icon: item.icon,
          tradable: item.tradable,
          buyPrice: price?.buyPrice ?? null,
          sellPrice: price?.sellPrice ?? null,
          buyQuantity: price?.buyQuantity ?? null,
          sellQuantity: price?.sellQuantity ?? null,
        } satisfies ItemSummary,
      ] as const;
    }),
  );
  return ids
    .map((id) => byId.get(id))
    .filter((summary): summary is ItemSummary => summary !== undefined);
}
