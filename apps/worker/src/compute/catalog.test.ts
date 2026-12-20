import {
  exchangeRates,
  exchangeRecipes,
  forgeRecipes,
  items,
  pricesCurrent,
  recipeIngredients,
  recipes,
  vendorOffers,
} from "@gw2-tools/db";
import { describe, expect, it } from "vitest";

import { freshDb, seedCurrencies } from "../test-utils.js";
import { loadCatalog } from "./catalog.js";

const NOW = new Date("2026-12-20T12:00:00.000Z");

describe("loadCatalog", () => {
  it("loads a snapshot, excluding and reporting unusable rows", async () => {
    const db = await freshDb();
    await seedCurrencies(db);
    await db.insert(items).values([
      { id: 1, name: "Ore", type: "CraftingMaterial", tradable: true },
      { id: 2, name: "Ingot", type: "CraftingMaterial", tradable: true },
      { id: 3, name: "Bound", type: "Trinket", tradable: false },
    ]);
    await db.insert(pricesCurrent).values([
      { itemId: 1, buyPrice: 90, sellPrice: 120, updatedAt: NOW },
      // Stale price for a non-tradable item: must not become a quote.
      { itemId: 3, buyPrice: 10, sellPrice: 20, updatedAt: NOW },
    ]);
    await db.insert(recipes).values([
      { id: 10, type: "Refinement", outputItemId: 2, outputCount: 1 },
      { id: 11, type: "Refinement", outputItemId: 2, outputCount: 0 },
      { id: 12, type: "Refinement", outputItemId: 2, outputCount: 1 },
    ]);
    await db.insert(recipeIngredients).values([
      { recipeId: 10, position: 0, itemId: 1, count: 3 },
      { recipeId: 11, position: 0, itemId: 1, count: 1 },
      // Recipe 12 deliberately has no ingredients.
    ]);
    await db.insert(forgeRecipes).values({
      outputItemId: 2,
      outputCount: 1,
      source: "wiki",
    });
    await db.insert(vendorOffers).values([
      { itemId: 2, currencyId: "laurel", costAmount: 5, quantity: 1 },
      { itemId: 2, currencyId: null, costAmount: 5, quantity: 1 },
    ]);
    await db.insert(exchangeRecipes).values([
      {
        name: "Laurel to ingot",
        inputs: [{ kind: "currency", currencyId: "laurel", count: 1 }],
        outputs: [{ kind: "item", itemId: 2, count: 1 }],
      },
      {
        name: "Laurel to mystery",
        inputs: [{ kind: "currency", currencyId: "laurel", count: 1 }],
        outputs: [{ kind: "currency", currencyId: "mystery", count: 1 }],
      },
      {
        name: "Broken",
        inputs: [{ bogus: true }],
        outputs: [{ kind: "item", itemId: 2, count: 1 }],
      },
    ]);
    await db.insert(exchangeRates).values([
      {
        pair: "gems_to_gold",
        quantity: 800,
        coinsPerGem: 190,
        recordedAt: new Date(NOW.getTime() - 3_600_000),
      },
      {
        pair: "gems_to_gold",
        quantity: 800,
        coinsPerGem: 200,
        recordedAt: NOW,
      },
    ]);

    const snapshot = await loadCatalog(db, NOW, {
      includeEvData: true,
      includeDeltaHistory: true,
    });

    expect(snapshot.itemIds).toEqual([1, 2, 3]);
    expect(snapshot.catalog.prices.get(1)?.buyPrice).toBe(90n);
    expect(snapshot.catalog.prices.has(3)).toBe(false);
    expect(snapshot.diagnostics.ignoredNonTradablePrices).toBe(1);
    expect(snapshot.catalog.recipes.map((recipe) => recipe.id)).toEqual([10]);
    expect(snapshot.diagnostics.invalidRecipes.map((row) => row.id)).toEqual([
      11, 12,
    ]);
    // Forge recipe has no ingredients: excluded, not free.
    expect(snapshot.catalog.forgeRecipes).toEqual([]);
    expect(snapshot.diagnostics.invalidForgeRecipes).toHaveLength(1);
    expect(snapshot.vendorOfferRows).toHaveLength(1);
    expect(snapshot.diagnostics.invalidVendorOffers).toHaveLength(1);
    expect(snapshot.diagnostics.unknownCurrencyIds).toEqual(["mystery"]);
    expect(snapshot.exchangeRecipes.map((recipe) => recipe.name)).toEqual([
      "Laurel to ingot",
      "Laurel to mystery",
    ]);
    expect(snapshot.diagnostics.invalidExchangeRecipes).toHaveLength(1);
    expect(snapshot.exchangeQuotes.get("gems_to_gold")?.coinsPerGem).toBe(200);
    expect(snapshot.priceRange?.count).toBe(1);
    expect(snapshot.pricesLastFullCycleAt).toBeNull();
  });

  it("handles an empty database (cold start)", async () => {
    const db = await freshDb();
    const snapshot = await loadCatalog(db, NOW, {
      includeEvData: true,
      includeDeltaHistory: true,
    });
    expect(snapshot.itemIds).toEqual([]);
    expect(snapshot.catalog.recipes).toEqual([]);
    expect(snapshot.priceRange).toBeNull();
    expect(snapshot.exchangeQuotes.size).toBe(0);
  });
});
