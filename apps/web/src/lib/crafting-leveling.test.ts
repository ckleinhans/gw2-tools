import { describe, expect, it } from "vitest";

import {
  estimatedGain,
  nearTopQuantity,
  planLeveling,
  type LevelingRecipe,
} from "./crafting-leveling";

const recipe = (over: Partial<LevelingRecipe>): LevelingRecipe => ({
  recipeId: 1,
  type: "Boots",
  minRating: 0,
  outputItemId: 10,
  outputName: "Boots",
  outputCount: 1,
  requiresUnlock: false,
  ingredients: [{ itemId: 2, name: "Ore", count: 2, buyPrice: 100 }],
  outputSellPrice: 0,
  outputBuyPrice: 0,
  ...over,
});

describe("estimatedGain", () => {
  it("uses documented multipliers, spans, and linear decay", () => {
    // Finished item: 1.4 at min rating, decaying to 0 at +40.
    expect(estimatedGain(recipe({}), 0)).toBeCloseTo(1.4);
    expect(estimatedGain(recipe({}), 20)).toBeCloseTo(0.7);
    expect(estimatedGain(recipe({}), 40)).toBe(0);
    expect(estimatedGain(recipe({ minRating: 100 }), 50)).toBe(0);
    // Refinement 0.3/25, component 0.6/25.
    expect(estimatedGain(recipe({ type: "Refinement" }), 0)).toBeCloseTo(0.3);
    expect(estimatedGain(recipe({ type: "Component" }), 0)).toBeCloseTo(0.6);
    expect(estimatedGain(recipe({ type: "Refinement" }), 25)).toBe(0);
    // Exotic equipment 1.85/250.
    expect(
      estimatedGain(recipe({ outputRarity: "Exotic", minRating: 400 }), 400),
    ).toBeCloseTo(1.85);
  });

  it("applies discovery and quality bonuses additively", () => {
    // Discovery +125%: a fine finished discovery is ~3.15 rating.
    expect(estimatedGain(recipe({}), 0, true)).toBeCloseTo(1.4 * 2.25);
    // Masterwork +100%, stacking with discovery.
    expect(
      estimatedGain(recipe({ outputRarity: "Masterwork" }), 0, true),
    ).toBeCloseTo(1.4 * 3.25);
    // Rare +225%.
    expect(estimatedGain(recipe({ outputRarity: "Rare" }), 0)).toBeCloseTo(
      1.4 * 3.25,
    );
    // Exotic discovery is +100%, not +125%: 1.85 * 2 at min rating.
    expect(
      estimatedGain(
        recipe({ outputRarity: "Exotic", minRating: 400 }),
        400,
        true,
      ),
    ).toBeCloseTo(1.85 * 2);
  });

  it("sums order-book quantity within 5% of the top price", () => {
    const buys = [
      { unitPrice: 1000, quantity: 2 },
      { unitPrice: 960, quantity: 3 },
      { unitPrice: 900, quantity: 50 },
    ];
    expect(nearTopQuantity(buys, "buy")).toBe(5);
    const sells = [
      { unitPrice: 1000, quantity: 4 },
      { unitPrice: 1040, quantity: 6 },
      { unitPrice: 1200, quantity: 90 },
    ];
    expect(nearTopQuantity(sells, "sell")).toBe(10);
    expect(nearTopQuantity([], "buy")).toBe(0);
  });
});

describe("planLeveling", () => {
  it("cheap picks lowest net cost per gain; owned materials reduce shopping", () => {
    const cheap = recipe({ recipeId: 1 });
    const pricey = recipe({
      recipeId: 2,
      ingredients: [{ itemId: 3, name: "Gem", count: 1, buyPrice: 9999 }],
    });
    const plan = planLeveling([pricey, cheap], {
      mode: "cheap",
      startRating: 0,
      targetRating: 25,
      owned: new Map([[2, 10]]),
    });
    expect(plan.steps.every((s) => s.recipe.recipeId === 1)).toBe(true);
    const oreBought = plan.totalCrafts * 2 - 10;
    expect(plan.shoppingList).toEqual([
      { itemId: 2, name: "Ore", count: oreBought, cost: oreBought * 100 },
    ]);
    expect(plan.totalNetCost).toBe(oreBought * 100);
  });

  it("levels by discovering distinct recipes, not repeating one", () => {
    const catalog = Array.from({ length: 30 }, (_, i) =>
      recipe({ recipeId: i + 1, discoverable: true }),
    );
    const plan = planLeveling(catalog, {
      mode: "cheap",
      startRating: 0,
      targetRating: 35,
    });
    // Each discovery is worth ~3 rating, so 35 rating takes far
    // fewer crafts than repeating a known recipe (~1.4 decaying).
    expect(plan.totalCrafts).toBeLessThan(30);
    expect(plan.steps.some((s) => s.discovery)).toBe(true);
  });

  it("caps resale credit so illiquid listings cannot fake profit", () => {
    const illiquid = recipe({
      recipeId: 1,
      ingredients: [{ itemId: 2, name: "Ore", count: 1, buyPrice: 100 }],
      outputSellPrice: 1_000_000,
      outputBuyPrice: 1_000_000,
    });
    const plan = planLeveling([illiquid], {
      mode: "cheap",
      startRating: 0,
      targetRating: 25,
    });
    expect(plan.totalNetCost).toBeGreaterThanOrEqual(0);
  });

  it("fast prefers high-gain crafts and respects unlocks", () => {
    const refine = recipe({ recipeId: 1, type: "Refinement" });
    const boots = recipe({ recipeId: 2, discoverable: true });
    const locked = recipe({
      recipeId: 3,
      requiresUnlock: true,
      ingredients: [{ itemId: 2, name: "Ore", count: 1, buyPrice: 1 }],
    });
    const plan = planLeveling([refine, boots, locked], {
      mode: "fast",
      startRating: 0,
      targetRating: 25,
      unlockedRecipeIds: new Set(),
    });
    expect(plan.steps[0]?.recipe.recipeId).toBe(2);
    expect(plan.totalCrafts).toBeLessThan(30);
  });

  it("personalized start rating skips finished bands", () => {
    const plan = planLeveling([recipe({ minRating: 400 })], {
      mode: "cheap",
      startRating: 400,
      targetRating: 425,
    });
    expect(plan.steps.length).toBeGreaterThan(0);
    expect(plan.steps[0]?.fromRating).toBe(400);
  });

  it("Armorsmith-like catalog lands in guide magnitude, not thousands of gold", () => {
    // Synthetic catalog shaped like a real armor discipline: each
    // 25-rating band has many discoverable finished recipes whose
    // components cost a few silver early and a few gold in the
    // exotic tier, reselling near ingredient cost.
    const catalog: LevelingRecipe[] = [];
    let id = 1;
    for (let band = 0; band < 500; band += 25) {
      const exotic = band >= 400;
      const ingredientCost = exotic ? 40_000 : 200 + band * 8;
      for (let variant = 0; variant < 24; variant++) {
        catalog.push(
          recipe({
            recipeId: id++,
            minRating: band,
            discoverable: true,
            outputRarity: exotic
              ? "Exotic"
              : band % 75 === 50
                ? "Masterwork"
                : "Fine",
            ingredients: [
              {
                itemId: 1000 + band,
                name: "Components",
                count: 1,
                buyPrice: ingredientCost,
                buyOrderPrice: Math.floor(ingredientCost * 0.8),
              },
            ],
            outputSellPrice: Math.floor(ingredientCost * 0.9),
            outputBuyPrice: Math.floor(ingredientCost * 0.7),
          }),
        );
      }
      // Refinement available below the exotic tier, near break-even.
      if (band < 400)
        catalog.push(
          recipe({
            recipeId: id++,
            type: "Refinement",
            minRating: band,
            ingredients: [
              {
                itemId: 2000 + band,
                name: "Ore",
                count: 2,
                buyPrice: 60,
                buyOrderPrice: 50,
              },
            ],
            outputSellPrice: 110,
            outputBuyPrice: 100,
          }),
        );
    }
    const plan = planLeveling(catalog, {
      mode: "cheap",
      startRating: 0,
      targetRating: 500,
    });
    // Real guides: hundreds to ~1,700 crafts including
    // intermediates, tens of gold net.
    expect(plan.totalCrafts).toBeGreaterThan(50);
    expect(plan.totalCrafts).toBeLessThan(2000);
    expect(plan.totalNetCost).toBeGreaterThan(0);
    expect(plan.totalNetCost).toBeLessThan(200 * 10_000);
    // gw2crafts-style accounting: initial - recovery = final, and
    // the shopping/sell lists add up to those totals.
    expect(plan.totalGrossCost - plan.totalResaleCredit).toBe(
      plan.totalNetCost,
    );
    expect(plan.shoppingList.reduce((sum, r) => sum + r.cost, 0)).toBe(
      plan.totalGrossCost,
    );
    expect(plan.sellList.reduce((sum, r) => sum + r.credit, 0)).toBe(
      plan.totalResaleCredit,
    );
    expect(plan.sellList.length).toBeGreaterThan(0);
    // Steps are in crafting order: bands never go backwards.
    const bands = plan.steps.map((step) => step.fromRating);
    expect(bands).toEqual([...bands].sort((a, b) => a - b));
  });
  it("never uses recipe-sheet recipes the account has not unlocked", () => {
    const sheet = recipe({
      recipeId: 9,
      requiresUnlock: true,
      discoverable: false,
      outputRarity: "Exotic",
      ingredients: [{ itemId: 2, name: "Ore", count: 1, buyPrice: 1 }],
      outputBuyPrice: 100_000,
    });
    const normal = recipe({ recipeId: 1, discoverable: true });
    const anonymous = planLeveling([sheet, normal], {
      mode: "fast",
      startRating: 0,
      targetRating: 25,
    });
    expect(anonymous.steps.every((step) => step.recipe.recipeId !== 9)).toBe(
      true,
    );
    const unlocked = planLeveling([sheet, normal], {
      mode: "fast",
      startRating: 0,
      targetRating: 25,
      unlockedRecipeIds: new Set([9]),
    });
    expect(unlocked.steps.some((step) => step.recipe.recipeId === 9)).toBe(
      true,
    );
  });

  it("does not grind a zero-net recipe into its XP asymptote", () => {
    // A masterwork recipe whose output resells far above ingredient
    // cost used to look free forever: gain decays toward zero at
    // the span edge without ever reaching it, so cheap mode
    // repeated it to the craft cap and bought hundreds of
    // thousands of ingredients.
    const catalog: LevelingRecipe[] = [];
    let id = 1;
    for (let band = 0; band < 500; band += 25) {
      catalog.push(
        recipe({
          recipeId: id++,
          minRating: band,
          discoverable: true,
          outputRarity: "Masterwork",
          ingredients: [
            { itemId: 100 + band, name: "Parts", count: 8, buyPrice: 50 },
          ],
          outputBuyPrice: 100_000,
          outputBuyQuantity: 100,
        }),
      );
      catalog.push(
        recipe({
          recipeId: id++,
          minRating: band,
          discoverable: true,
          outputRarity: "Fine",
          ingredients: [
            { itemId: 200 + band, name: "Scraps", count: 2, buyPrice: 30 },
          ],
          outputBuyPrice: 20,
          outputBuyQuantity: 1000,
        }),
      );
    }
    const plan = planLeveling(catalog, {
      mode: "cheap",
      startRating: 0,
      targetRating: 500,
    });
    expect(plan.reachedRating).toBe(500);
    expect(plan.totalCrafts).toBeLessThan(1000);
    for (const row of plan.shoppingList) expect(row.count).toBeLessThan(5000);
    expect(plan.totalNetCost).toBeGreaterThan(0);
    expect(plan.totalResaleCredit).toBeLessThanOrEqual(
      Math.floor(plan.totalGrossCost * 0.9),
    );
  });

  it("crafts cheaper intermediates instead of buying them", () => {
    const component = recipe({
      recipeId: 2,
      type: "Component",
      outputItemId: 20,
      outputName: "Panel",
      ingredients: [{ itemId: 3, name: "Ingot", count: 1, buyPrice: 10 }],
    });
    const finished = recipe({
      recipeId: 1,
      discoverable: true,
      ingredients: [{ itemId: 20, name: "Panel", count: 2, buyPrice: 1000 }],
    });
    const plan = planLeveling([finished, component], {
      mode: "cheap",
      startRating: 0,
      targetRating: 10,
    });
    expect(plan.steps.some((step) => step.recipe.recipeId === 2)).toBe(true);
    expect(plan.shoppingList.some((row) => row.itemId === 20)).toBe(false);
    expect(plan.shoppingList.some((row) => row.itemId === 3)).toBe(true);
  });

  it("prices ingredients at sell listings in both modes", () => {
    const catalog = [
      recipe({
        recipeId: 1,
        discoverable: true,
        ingredients: [
          {
            itemId: 2,
            name: "Ore",
            count: 1,
            buyPrice: 100,
            buyOrderPrice: 1,
          },
        ],
      }),
    ];
    for (const mode of ["cheap", "fast"] as const) {
      const plan = planLeveling(catalog, {
        mode,
        startRating: 0,
        targetRating: 10,
      });
      expect(plan.shoppingList).toEqual([
        {
          itemId: 2,
          name: "Ore",
          count: plan.totalCrafts,
          cost: plan.totalCrafts * 100,
        },
      ]);
    }
  });

  it("caps resale credit at the number of buy orders", () => {
    const catalog = [
      recipe({
        recipeId: 1,
        discoverable: true,
        ingredients: [{ itemId: 2, name: "Ore", count: 1, buyPrice: 100 }],
        outputBuyPrice: 100,
        outputBuyQuantity: 2,
      }),
    ];
    const plan = planLeveling(catalog, {
      mode: "cheap",
      startRating: 0,
      targetRating: 25,
    });
    expect(plan.totalCrafts).toBeGreaterThan(2);
    expect(plan.totalResaleCredit).toBeLessThanOrEqual(
      Math.floor(2 * 100 * 0.85),
    );
  });

  it("carries icon and rarity through to shopping and sell rows", () => {
    const catalog = [
      recipe({
        recipeId: 1,
        outputIcon: "https://render.guildwars2.com/file/boots.png",
        outputRarity: "Masterwork",
        ingredients: [
          {
            itemId: 2,
            name: "Ore",
            count: 1,
            buyPrice: 100,
            icon: "https://render.guildwars2.com/file/ore.png",
            rarity: "Fine",
          },
        ],
        outputBuyPrice: 50,
        outputBuyQuantity: 100,
      }),
    ];
    const plan = planLeveling(catalog, {
      mode: "cheap",
      startRating: 0,
      targetRating: 25,
    });
    expect(plan.shoppingList[0]).toMatchObject({
      itemId: 2,
      icon: "https://render.guildwars2.com/file/ore.png",
      rarity: "Fine",
    });
    expect(plan.sellList[0]).toMatchObject({
      itemId: 10,
      icon: "https://render.guildwars2.com/file/boots.png",
      rarity: "Masterwork",
    });
  });

  it("caps resale by near-top depth, else proxies from aggregate", () => {
    const base = recipe({
      recipeId: 1,
      discoverable: true,
      ingredients: [{ itemId: 2, name: "Ore", count: 1, buyPrice: 100 }],
      outputBuyPrice: 100,
      outputBuyQuantity: 1000,
    });
    const withDepth = planLeveling([{ ...base, outputBuyNearTopQuantity: 3 }], {
      mode: "cheap",
      startRating: 0,
      targetRating: 25,
    });
    expect(withDepth.totalCrafts).toBeGreaterThan(3);
    expect(withDepth.totalResaleCredit).toBe(Math.floor(3 * 100 * 0.85));
    // No depth: creditable quantity proxies at 10% of aggregate
    // orders, so 20 aggregate orders credit at most 2 units even
    // though the plan produced more.
    const proxied = planLeveling([{ ...base, outputBuyQuantity: 20 }], {
      mode: "cheap",
      startRating: 0,
      targetRating: 25,
    });
    expect(proxied.totalCrafts).toBeGreaterThan(2);
    expect(proxied.totalResaleCredit).toBe(Math.floor(2 * 100 * 0.85));
    // No quantity data at all: credited value is haircut in half.
    const unknown = planLeveling([{ ...base, outputBuyQuantity: null }], {
      mode: "cheap",
      startRating: 0,
      targetRating: 25,
    });
    expect(unknown.totalResaleCredit).toBe(
      Math.floor(unknown.totalCrafts * 100 * 0.85 * 0.5),
    );
  });

  it("prices bulk ingredient buys beyond sell depth higher", () => {
    const catalog = [
      recipe({
        recipeId: 1,
        discoverable: true,
        ingredients: [
          {
            itemId: 2,
            name: "Ore",
            count: 10,
            buyPrice: 100,
            sellQuantity: 1000,
            sellNearTopQuantity: 15,
          },
        ],
      }),
    ];
    const plan = planLeveling(catalog, {
      mode: "cheap",
      startRating: 0,
      targetRating: 10,
    });
    const bought = plan.totalCrafts * 10;
    expect(bought).toBeGreaterThan(15);
    // First 15 units at list, the rest at +25%.
    expect(plan.shoppingList[0]?.cost).toBe(
      Math.round(15 * 100 + (bought - 15) * 125),
    );
    // Vendor supply is not depth-capped.
    const vendor = planLeveling(
      [
        recipe({
          recipeId: 1,
          discoverable: true,
          ingredients: [
            {
              itemId: 2,
              name: "Ore",
              count: 10,
              buyPrice: 100,
              vendorPrice: 90,
              sellQuantity: 10,
              sellNearTopQuantity: 1,
            },
          ],
        }),
      ],
      { mode: "cheap", startRating: 0, targetRating: 10 },
    );
    expect(vendor.shoppingList[0]?.cost).toBe(vendor.totalCrafts * 10 * 90);
  });

  it("splits subtotals at 400 and by material tier", () => {
    const catalog: LevelingRecipe[] = [];
    let id = 1;
    for (let band = 0; band < 500; band += 25) {
      catalog.push(
        recipe({
          recipeId: id++,
          minRating: band,
          discoverable: true,
          outputRarity: band >= 400 ? "Exotic" : "Fine",
          ingredients: [
            { itemId: 100 + band, name: "Parts", count: 1, buyPrice: 100 },
          ],
          outputBuyPrice: 50,
          outputBuyQuantity: 1000,
        }),
      );
    }
    const plan = planLeveling(catalog, {
      mode: "fast",
      startRating: 0,
      targetRating: 500,
    });
    expect(plan.segments.map((x) => [x.fromRating, x.toRating])).toEqual([
      [0, 400],
      [400, 500],
    ]);
    expect(plan.tiers.map((x) => x.fromRating)).toEqual([
      0, 75, 150, 225, 300, 400,
    ]);
    for (const parts of [plan.segments, plan.tiers]) {
      expect(parts.reduce((sum, x) => sum + x.crafts, 0)).toBe(
        plan.totalCrafts,
      );
      expect(parts.reduce((sum, x) => sum + x.grossCost, 0)).toBe(
        plan.totalGrossCost,
      );
      expect(parts.reduce((sum, x) => sum + x.resaleCredit, 0)).toBe(
        plan.totalResaleCredit,
      );
      expect(parts.reduce((sum, x) => sum + x.netCost, 0)).toBe(
        plan.totalNetCost,
      );
    }
    // No split when the plan does not cross 400.
    const partial = planLeveling(catalog, {
      mode: "fast",
      startRating: 400,
      targetRating: 500,
    });
    expect(partial.segments).toHaveLength(1);
  });

  it("never levels on upgrade components like agony infusions", () => {
    const infusion = recipe({
      recipeId: 9,
      type: "UpgradeComponent",
      minRating: 0,
      discoverable: true,
      ingredients: [{ itemId: 2, name: "Ore", count: 1, buyPrice: 1 }],
      outputBuyPrice: 100_000,
      outputBuyQuantity: 1000,
    });
    const normal = recipe({ recipeId: 1, discoverable: true });
    const plan = planLeveling([infusion, normal], {
      mode: "fast",
      startRating: 0,
      targetRating: 25,
    });
    expect(plan.steps.every((step) => step.recipe.recipeId !== 9)).toBe(true);
  });

  it("prices karma vendor ingredients at 0 gold and reports karma", () => {
    const karmaRecipe = recipe({
      recipeId: 1,
      discoverable: true,
      ingredients: [
        {
          itemId: 2,
          name: "Basil Leaf",
          count: 2,
          buyPrice: 500,
          vendorPrice: 0,
          vendorKarma: 3,
        },
      ],
    });
    const plan = planLeveling([karmaRecipe], {
      mode: "cheap",
      startRating: 0,
      targetRating: 25,
    });
    expect(plan.totalGrossCost).toBe(0);
    const karma = plan.shoppingList.find((row) => row.itemId === -2);
    expect(karma?.count).toBe(plan.totalCrafts * 2 * 3);
    expect(karma?.cost).toBe(0);
  });

  it("levels Scribe on guild decorations and schematics", () => {
    const catalog = [
      recipe({
        recipeId: 1,
        type: "GuildDecoration",
        minRating: 0,
        outputName: "Basic Chair",
      }),
      recipe({
        recipeId: 2,
        type: "GuildConsumableWvw",
        minRating: 25,
        outputName: "Schematic: Minor Supply Drop",
      }),
    ];
    const plan = planLeveling(catalog, {
      mode: "cheap",
      startRating: 0,
      targetRating: 50,
    });
    expect(plan.reachedRating).toBe(50);
    expect(plan.steps.length).toBeGreaterThan(0);
  });
});
