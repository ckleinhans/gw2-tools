import {
  computedCosts,
  items,
  pricesCurrent,
  recipeIngredients,
  recipes,
  type Db,
} from "@gw2-tools/db";
import type { Gw2ApiClient } from "@gw2-tools/gw2-api";
import { asc, inArray } from "drizzle-orm";

import {
  craftVsBuy,
  dailyCraftingEconomics,
  type DailyCraftingEconomics,
  dailyCraftingItemName,
  FALLBACK_DAILY_CRAFTING_IDS,
  knownDailyCrafting,
  mergeDailyCraftingIds,
  type CraftVsBuy,
} from "@/lib/daily-crafting";
import { defaultAccountDeps } from "@/server/account";
import type { AccountSession } from "@/server/account-session";

/**
 * Daily crafting tracker, server side.
 *
 * The list itself comes from the official GW2 API
 * (`/v2/dailycrafting`). Each id is matched to a catalog item by
 * name so the page can show the icon, the recipe, current prices,
 * and the computed cost of crafting it. When an account session is
 * connected and carries the `progression` scope, the account's
 * already-done ids (`/v2/account/dailycrafting`) mark each row.
 *
 * Everything degrades instead of failing: no session means the
 * public list with no done marks, a missing scope or a failed
 * account lookup means a warning next to the public list, an
 * unreachable GW2 API means the usual five ids with a warning, and
 * a missing or empty catalog means rows without prices. Upstream
 * error text is never surfaced (it can echo request details), and
 * the session subtoken is only ever passed to the API client.
 */

export interface DailyCraftingItemRef {
  itemId: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  tradable: boolean;
  buyPrice: number | null;
  sellPrice: number | null;
}

export interface DailyCraftingRecipe {
  recipeId: number;
  disciplines: string[];
  minRating: number;
  outputCount: number;
  ingredients: {
    itemId: number | null;
    name: string;
    icon: string | null;
    rarity: string | null;
    count: number;
  }[];
}

export interface DailyCraftingRow {
  /** API id, e.g. "lump_of_mithrillium". */
  id: string;
  label: string;
  note: string | null;
  /** Done today, or null when account data is unknown. */
  done: boolean | null;
  /** Catalog match for the daily item itself, when there is one. */
  item: DailyCraftingItemRef | null;
  recipe: DailyCraftingRecipe | null;
  /** Computed ingredient cost, when the catalog has one. */
  costToCraft: number | null;
  /** Computed direct-buy cost, falling back to the sell listing. */
  directBuy: number | null;
  verdict: CraftVsBuy;
  /** Bound label, opportunity cost (dash when bound), profit. */
  economics: DailyCraftingEconomics;
  /** Tradable material this feeds into, when known and catalogued. */
  usedFor: DailyCraftingItemRef | null;
}

export interface DailyCraftingData {
  rows: DailyCraftingRow[];
  /** Where the id list came from. */
  source: "api" | "fallback";
  account: {
    connected: boolean;
    accountName: string | null;
    /** True when done marks came from the account. */
    doneKnown: boolean;
    doneCount: number;
  };
  warnings: string[];
  fetchedAt: string;
}

export interface DailyCraftingDeps {
  client: Pick<Gw2ApiClient, "dailyCraftingIds" | "accountDailyCrafting">;
  now: () => number;
}

export function defaultDailyCraftingDeps(): DailyCraftingDeps {
  // Share the account traffic's client so its rate-limit bucket
  // covers this page too.
  return { client: defaultAccountDeps().client, now: Date.now };
}

export async function getDailyCrafting(
  db: Db | null,
  session: AccountSession | null,
  deps: DailyCraftingDeps = defaultDailyCraftingDeps(),
): Promise<DailyCraftingData> {
  const warnings: string[] = [];

  let ids: readonly string[];
  let source: DailyCraftingData["source"] = "api";
  try {
    ids = await deps.client.dailyCraftingIds();
    if (ids.length === 0) throw new Error("empty daily crafting list");
  } catch {
    ids = FALLBACK_DAILY_CRAFTING_IDS;
    source = "fallback";
    warnings.push(
      "Could not reach the Guild Wars 2 API just now, so this is the usual list of daily crafts. It may be missing anything new.",
    );
  }

  let doneIds: string[] | null = null;
  if (session && !session.scopes.includes("progression")) {
    warnings.push(
      "Your connected key does not include the progression permission, so this page cannot see what you have already crafted today. Add progression when you create a key to get the done marks.",
    );
  } else if (session) {
    try {
      doneIds = await deps.client.accountDailyCrafting(session.subtoken);
    } catch {
      warnings.push(
        "Could not load your account's daily crafting from the Guild Wars 2 API, so nothing is marked done. The list below is still the public one.",
      );
    }
  }

  const entries = mergeDailyCraftingIds(ids, doneIds);

  let catalog = new Map<string, CatalogEntry>();
  if (db) {
    try {
      catalog = await loadCatalog(
        db,
        entries.map((entry) => entry.id),
      );
    } catch {
      warnings.push(
        "Prices and recipes could not be loaded from the catalog, so the rows below are names only for now.",
      );
    }
  }

  const rows = entries.map((entry): DailyCraftingRow => {
    const known = knownDailyCrafting(entry.id);
    const own = catalog.get(dailyCraftingItemName(entry.id)) ?? null;
    const usedFor =
      known?.usedForName != null
        ? (catalog.get(known.usedForName)?.item ?? null)
        : null;
    const directBuy = own?.directBuy ?? own?.item.sellPrice ?? null;
    return {
      id: entry.id,
      label: entry.label,
      note: known?.note ?? null,
      done: entry.done,
      item: own?.item ?? null,
      recipe: own?.recipe ?? null,
      costToCraft: own?.costToCraft ?? null,
      directBuy,
      verdict: craftVsBuy({
        costToCraft: own?.costToCraft ?? null,
        directBuy,
        tradable: own?.item.tradable ?? null,
      }),
      economics: dailyCraftingEconomics({
        tradable: own?.item.tradable ?? null,
        directBuy,
        sellValue: usedFor?.sellPrice ?? own?.item.sellPrice ?? null,
      }),
      usedFor,
    };
  });

  return {
    rows,
    source,
    account: {
      connected: session !== null,
      accountName: session?.accountName ?? null,
      doneKnown: doneIds !== null,
      doneCount: rows.filter((row) => row.done === true).length,
    },
    warnings,
    fetchedAt: new Date(deps.now()).toISOString(),
  };
}

interface CatalogEntry {
  item: DailyCraftingItemRef;
  recipe: DailyCraftingRecipe | null;
  costToCraft: number | null;
  directBuy: number | null;
}

/**
 * Match daily-crafting ids (and the materials they feed into) to
 * catalog items by exact name, then attach prices, computed costs,
 * and one recipe each. The recipe the cost solver picked wins when
 * there is one; otherwise the lowest-rating recipe is shown.
 */
async function loadCatalog(
  db: Db,
  ids: readonly string[],
): Promise<Map<string, CatalogEntry>> {
  const names = new Set<string>();
  for (const id of ids) {
    names.add(dailyCraftingItemName(id));
    const usedForName = knownDailyCrafting(id)?.usedForName;
    if (usedForName) names.add(usedForName);
  }
  if (names.size === 0) return new Map();

  const itemRows = await db
    .select()
    .from(items)
    .where(inArray(items.name, [...names]));
  if (itemRows.length === 0) return new Map();
  const itemIds = itemRows.map((row) => row.id);

  const [priceRows, computedRows, recipeRows] = await Promise.all([
    db
      .select()
      .from(pricesCurrent)
      .where(inArray(pricesCurrent.itemId, itemIds)),
    db
      .select()
      .from(computedCosts)
      .where(inArray(computedCosts.itemId, itemIds)),
    db
      .select()
      .from(recipes)
      .where(inArray(recipes.outputItemId, itemIds))
      .orderBy(asc(recipes.minRating), asc(recipes.id)),
  ]);
  const priceByItem = new Map(priceRows.map((row) => [row.itemId, row]));
  const computedByItem = new Map(computedRows.map((row) => [row.itemId, row]));

  const recipeByItem = new Map<number, (typeof recipeRows)[number]>();
  for (const item of itemRows) {
    const candidates = recipeRows.filter((row) => row.outputItemId === item.id);
    if (candidates.length === 0) continue;
    const solverPick = computedByItem.get(item.id)?.recipeId;
    recipeByItem.set(
      item.id,
      candidates.find((row) => row.id === solverPick) ?? candidates[0]!,
    );
  }

  const ingredientsByRecipe = new Map<
    number,
    DailyCraftingRecipe["ingredients"]
  >();
  const chosenRecipeIds = [...recipeByItem.values()].map((row) => row.id);
  if (chosenRecipeIds.length > 0) {
    const ingredientRows = await db
      .select()
      .from(recipeIngredients)
      .where(inArray(recipeIngredients.recipeId, chosenRecipeIds))
      .orderBy(
        asc(recipeIngredients.recipeId),
        asc(recipeIngredients.position),
      );
    const ingredientItemIds = [
      ...new Set(
        ingredientRows
          .map((row) => row.itemId)
          .filter((id): id is number => id !== null),
      ),
    ];
    const ingredientItems = new Map<
      number,
      { name: string; icon: string | null; rarity: string | null }
    >();
    if (ingredientItemIds.length > 0) {
      const rows = await db
        .select({
          id: items.id,
          name: items.name,
          icon: items.icon,
          rarity: items.rarity,
        })
        .from(items)
        .where(inArray(items.id, ingredientItemIds));
      for (const row of rows) ingredientItems.set(row.id, row);
    }
    for (const row of ingredientRows) {
      const item =
        row.itemId !== null ? ingredientItems.get(row.itemId) : undefined;
      const list = ingredientsByRecipe.get(row.recipeId) ?? [];
      list.push({
        itemId: row.itemId,
        name:
          row.itemId !== null
            ? (item?.name ?? `Item ${row.itemId}`)
            : (row.currencyId ?? "Currency"),
        icon: item?.icon ?? null,
        rarity: item?.rarity ?? null,
        count: row.count,
      });
      ingredientsByRecipe.set(row.recipeId, list);
    }
  }

  const catalog = new Map<string, CatalogEntry>();
  for (const item of itemRows) {
    const price = priceByItem.get(item.id);
    const computed = computedByItem.get(item.id);
    const recipe = recipeByItem.get(item.id);
    catalog.set(item.name, {
      item: {
        itemId: item.id,
        name: item.name,
        icon: item.icon,
        rarity: item.rarity,
        tradable: item.tradable,
        buyPrice: price?.buyPrice ?? null,
        sellPrice: price?.sellPrice ?? null,
      },
      recipe: recipe
        ? {
            recipeId: recipe.id,
            disciplines: recipe.disciplines,
            minRating: recipe.minRating,
            outputCount: recipe.outputCount,
            ingredients: ingredientsByRecipe.get(recipe.id) ?? [],
          }
        : null,
      costToCraft: computed?.costToCraft ?? null,
      directBuy: computed?.directBuy ?? null,
    });
  }
  return catalog;
}
