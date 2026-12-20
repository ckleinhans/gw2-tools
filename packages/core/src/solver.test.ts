import { describe, expect, it } from "vitest";
import { rational } from "./rational.js";
import {
  createSolver,
  priceToBuy,
  priceToSell,
  sellValue,
  solveQuantity,
  solveUnitCost,
} from "./solver.js";
import type { Catalog } from "./types.js";

// Hand-computed fixture catalog.
// Item 1 "Ore": buy order 10, sell listing 20.
// Item 2 "Ingot": buy order 100, sell listing 120. Recipe 10: 2x Ore -> 1.
//   Craft cost (buy-order mode): 2 * (10+1) = 22. Buy: 101. Craft wins.
// Item 3 "Bar": no TP quote. Recipe 11: 3x Ingot -> 2 Bars.
//   Unit cost: 3*22/2 = 33 exactly.
// Item 4 "Widget": buy order 50, sell 60.
//   Recipe 12: 1x Bar + 1x Widget-part(5) -> 1. Part: buy 5, sell 9.
//   Craft: 33 + 6 = 39 < buy 51. Craft wins.
//   Recipe 13 (alt): 10x Ore -> 1 Widget = 110. Loses to recipe 12.
const catalog: Catalog = {
  prices: new Map([
    [1, { buyPrice: 10n, sellPrice: 20n }],
    [2, { buyPrice: 100n, sellPrice: 120n }],
    [4, { buyPrice: 50n, sellPrice: 60n }],
    [5, { buyPrice: 5n, sellPrice: 9n }],
  ]),
  recipes: [
    {
      id: 10,
      outputItemId: 2,
      outputCount: 1,
      ingredients: [{ kind: "item", itemId: 1, count: 2 }],
    },
    {
      id: 11,
      outputItemId: 3,
      outputCount: 2,
      ingredients: [{ kind: "item", itemId: 2, count: 3 }],
    },
    {
      id: 12,
      outputItemId: 4,
      outputCount: 1,
      ingredients: [
        { kind: "item", itemId: 3, count: 1 },
        { kind: "item", itemId: 5, count: 1 },
      ],
    },
    {
      id: 13,
      outputItemId: 4,
      outputCount: 1,
      ingredients: [{ kind: "item", itemId: 1, count: 10 }],
    },
  ],
};

describe("price helpers (original +1/-1, the original implementation)", () => {
  it("buy-order outbids by 1, instant-buy takes the listing", () => {
    expect(priceToBuy({ buyPrice: 10n, sellPrice: 20n }, "buy-order")).toBe(
      11n,
    );
    expect(priceToBuy({ buyPrice: 10n, sellPrice: 20n }, "instant-buy")).toBe(
      20n,
    );
    expect(
      priceToBuy({ buyPrice: 0n, sellPrice: null }, "buy-order"),
    ).toBeNull();
    expect(priceToBuy(undefined, "buy-order")).toBeNull();
  });

  it("list price undercuts by 1; sell value nets fees", () => {
    expect(priceToSell({ sellPrice: 120n })).toBe(119n);
    // List at 119: fees ceil(5.95)=6 + ceil(11.9)=12, net 101.
    expect(sellValue({ sellPrice: 120n }, "list")).toEqual(rational(101n));
    // Instant-sell into 100 buy order: fees 5 + 10, net 85.
    expect(sellValue({ buyPrice: 100n }, "instant-sell")).toEqual(
      rational(85n),
    );
    // Zero-price cold start: null, never NaN.
    expect(sellValue({ buyPrice: 0n, sellPrice: 0n }, "list")).toBeNull();
    expect(sellValue(undefined, "use")).toBeNull();
  });
});

describe("unit-cost solver", () => {
  it("craft beats buy when ingredients are cheaper", () => {
    const ingot = solveUnitCost(catalog, 2);
    expect(ingot.method).toBe("craft");
    expect(ingot.recipeId).toBe(10);
    expect(ingot.unitCost).toEqual(rational(22n));
  });

  it("multi-output recipe divides exactly", () => {
    const bar = solveUnitCost(catalog, 3);
    expect(bar.method).toBe("craft");
    expect(bar.unitCost).toEqual(rational(33n)); // 3*22/2
  });

  it("cheapest of multiple recipes wins; alternatives are reported", () => {
    const widget = solveUnitCost(catalog, 4);
    expect(widget.recipeId).toBe(12);
    expect(widget.unitCost).toEqual(rational(39n));
    const alt = widget.alternatives.find((a) => a.recipeId === 13);
    expect(alt?.unitCost).toEqual(rational(110n));
  });

  it("instant-buy mode reprices ingredients from sell listings", () => {
    // Ingot: 2 * 20 = 40 craft vs 120 buy.
    expect(
      solveUnitCost(catalog, 2, undefined, { priceMode: "instant-buy" })
        .unitCost,
    ).toEqual(rational(40n));
  });

  it("buy wins when crafting is dearer", () => {
    const dear: Catalog = {
      prices: new Map([
        [1, { buyPrice: 100n, sellPrice: 110n }],
        [2, { buyPrice: 50n, sellPrice: 60n }],
      ]),
      recipes: [
        {
          id: 10,
          outputItemId: 2,
          outputCount: 1,
          ingredients: [{ kind: "item", itemId: 1, count: 2 }],
        },
      ],
    };
    const result = solveUnitCost(dear, 2);
    expect(result.method).toBe("buy");
    expect(result.unitCost).toEqual(rational(51n));
  });

  it("unavailable item is infeasible with reasons, not a crash", () => {
    const result = solveUnitCost(catalog, 999);
    expect(result.feasible).toBe(false);
    expect(result.unitCost).toBeNull();
    expect(result.breakdown.reason).toContain("no TP quote");
  });

  it("zero-price cold start: no NaN, craft of unpriced is infeasible", () => {
    const cold: Catalog = {
      prices: new Map([
        [1, { buyPrice: 0n, sellPrice: 0n }],
        [2, { buyPrice: 0n, sellPrice: 0n }],
      ]),
      recipes: [
        {
          id: 10,
          outputItemId: 2,
          outputCount: 1,
          ingredients: [{ kind: "item", itemId: 1, count: 2 }],
        },
      ],
    };
    expect(solveUnitCost(cold, 2).feasible).toBe(false);
  });

  it("forge and vendor compete as acquisition methods", () => {
    const withForge: Catalog = {
      ...catalog,
      forgeRecipes: [
        {
          id: 100,
          outputItemId: 4,
          outputCount: 1,
          ingredients: [{ kind: "item", itemId: 1, count: 3 }],
        },
      ],
      vendorOffers: [
        { itemId: 5, currencyId: "coin", costAmount: 4, quantity: 1 },
      ],
    };
    // Forge Widget: 3*11 = 33 < craft 39. Vendor part: 4 < buy 6,
    // so craft recipe 12 drops to 33+4=37; forge still wins at 33.
    const widget = solveUnitCost(withForge, 4);
    expect(widget.method).toBe("forge");
    expect(widget.unitCost).toEqual(rational(33n));
    expect(solveUnitCost(withForge, 5).method).toBe("vendor");
  });

  it("currency ingredients need an opportunity-cost value", () => {
    const karmaCatalog: Catalog = {
      prices: new Map([[2, { buyPrice: 1000n, sellPrice: 1200n }]]),
      recipes: [
        {
          id: 10,
          outputItemId: 2,
          outputCount: 1,
          ingredients: [{ kind: "currency", currencyId: "karma", count: 100 }],
        },
      ],
    };
    // Unpriced karma: craft infeasible, buy wins.
    expect(solveUnitCost(karmaCatalog, 2).method).toBe("buy");
    // Karma at 1/2 c each: craft = 50c, wins.
    const valued = solveUnitCost(karmaCatalog, 2, {
      currencyValues: new Map([["karma", rational(1n, 2n)]]),
    });
    expect(valued.method).toBe("craft");
    expect(valued.unitCost).toEqual(rational(50n));
    expect(valued.breakdown.currencyCosts).toEqual([
      { currencyId: "karma", amount: rational(100n) },
    ]);
    // Zero mode: costed at 0 but tracked (original account materials).
    const zero = solveUnitCost(karmaCatalog, 2, undefined, {
      unpricedCurrency: "zero",
    });
    expect(zero.unitCost).toEqual(rational(0n));
    expect(zero.breakdown.currencyCosts[0]?.amount).toEqual(rational(100n));
  });

  it("user context gates locked recipes and discipline rating", () => {
    const gated: Catalog = {
      prices: catalog.prices,
      recipes: [
        {
          id: 10,
          outputItemId: 2,
          outputCount: 1,
          requiresUnlock: true,
          disciplines: ["Weaponsmith"],
          minRating: 400,
          ingredients: [{ kind: "item", itemId: 1, count: 2 }],
        },
      ],
    };
    // Anonymous (no context): assumed eligible.
    expect(solveUnitCost(gated, 2).method).toBe("craft");
    // Locked: buy instead.
    expect(
      solveUnitCost(gated, 2, { unlockedRecipeIds: new Set() }).method,
    ).toBe("buy");
    // Unlocked but under-rated.
    expect(
      solveUnitCost(gated, 2, {
        unlockedRecipeIds: new Set([10]),
        disciplines: new Map([["Weaponsmith", 300]]),
      }).method,
    ).toBe("buy");
    // Unlocked and rated.
    expect(
      solveUnitCost(gated, 2, {
        unlockedRecipeIds: new Set([10]),
        disciplines: new Map([["Weaponsmith", 500]]),
      }).method,
    ).toBe("craft");
  });

  it("cycles: cyclic branch is infeasible, buy fallback still works", () => {
    // A crafts from B, B crafts from A; both buyable. A buy 101, B buy 51.
    // A via B: B cheapest is buy 51 (B via A would cycle) => A craft 51.
    const cyclic: Catalog = {
      prices: new Map([
        [1, { buyPrice: 100n, sellPrice: 110n }],
        [2, { buyPrice: 50n, sellPrice: 60n }],
      ]),
      recipes: [
        {
          id: 10,
          outputItemId: 1,
          outputCount: 1,
          ingredients: [{ kind: "item", itemId: 2, count: 1 }],
        },
        {
          id: 11,
          outputItemId: 2,
          outputCount: 1,
          ingredients: [{ kind: "item", itemId: 1, count: 1 }],
        },
      ],
    };
    const solver = createSolver(cyclic);
    expect(solver.unitCost(1).unitCost).toEqual(rational(51n));
    expect(solver.unitCost(1).method).toBe("craft");
    // Solving B afterwards must not reuse a cycle-tainted memo for B:
    // B via A: A cheapest standalone is craft-from-B-buy = 51, so B craft
    // would be 51 > B buy 51; tie breaks to buy.
    expect(solver.unitCost(2).unitCost).toEqual(rational(51n));
    expect(solver.unitCost(2).method).toBe("buy");
  });

  it("pure cycle with no buy fallback is infeasible, not infinite", () => {
    const cyclic: Catalog = {
      prices: new Map(),
      recipes: [
        {
          id: 10,
          outputItemId: 1,
          outputCount: 1,
          ingredients: [{ kind: "item", itemId: 2, count: 1 }],
        },
        {
          id: 11,
          outputItemId: 2,
          outputCount: 1,
          ingredients: [{ kind: "item", itemId: 1, count: 1 }],
        },
        {
          id: 12,
          outputItemId: 3,
          outputCount: 1,
          ingredients: [{ kind: "item", itemId: 3, count: 1 }],
        },
      ],
    };
    expect(solveUnitCost(cyclic, 1).feasible).toBe(false);
    expect(solveUnitCost(cyclic, 3).feasible).toBe(false);
  });

  it("memoization: shared subtrees solve once, results identical", () => {
    const solver = createSolver(catalog);
    const first = solver.unitCost(4);
    const second = solver.unitCost(4);
    expect(second).toBe(first);
    const all = solver.solveAll([1, 2, 3, 4]);
    expect(all.get(3)?.unitCost).toEqual(rational(33n));
  });
});

describe("quantity-aware solving with owned inventory", () => {
  it("batch rounding: 3 Bars need 2 crafts (4 produced, 1 surplus)", () => {
    // 2 batches * 3 Ingots; Ingots craft from 2 Ore each: 12 Ore at 11c.
    const result = solveQuantity(catalog, 3, 3);
    expect(result.feasible).toBe(true);
    expect(result.totalCost).toEqual(rational(132n));
    expect(result.shoppingList).toEqual([
      { itemId: 1, quantity: 12, unitPrice: 11n, totalCost: 132n },
    ]);
    const barCraft = result.crafts.find((c) => c.recipeId === 11);
    expect(barCraft).toMatchObject({ batches: 2, produced: 4, surplus: 1 });
  });

  it("owned items are consumed before buying/crafting", () => {
    // Own 4 Ore and 1 Ingot. Want 2 Ingots: 1 owned, craft 1 from 2 owned
    // Ore => total 0, nothing to buy.
    const result = solveQuantity(catalog, 2, 2, {
      ownedItems: new Map([
        [1, 4],
        [2, 1],
      ]),
    });
    expect(result.totalCost).toEqual(rational(0n));
    expect(result.shoppingList).toEqual([]);
    expect(result.ownedUsed).toContainEqual({ itemId: 2, quantity: 1 });
    expect(result.ownedUsed).toContainEqual({ itemId: 1, quantity: 2 });
  });

  it("owned valuation at opportunity cost charges acquisition value", () => {
    const result = solveQuantity(
      catalog,
      2,
      1,
      { ownedItems: new Map([[2, 1]]) },
      { ownedValuation: "opportunity-cost" },
    );
    expect(result.totalCost).toEqual(rational(22n)); // unit craft cost
  });

  it("partial owned + shopping list for the rest", () => {
    // Want 5 Ingots, own 3 Ore. Craft all 5 (110c of Ore value):
    // need 10 Ore, 3 owned, buy 7 at 11 = 77.
    const result = solveQuantity(catalog, 2, 5, {
      ownedItems: new Map([[1, 3]]),
    });
    expect(result.totalCost).toEqual(rational(77n));
    expect(result.shoppingList).toEqual([
      { itemId: 1, quantity: 7, unitPrice: 11n, totalCost: 77n },
    ]);
  });

  it("owned currency is spent before valued currency", () => {
    const karmaCatalog: Catalog = {
      prices: new Map([[2, { buyPrice: 1000n, sellPrice: 1200n }]]),
      recipes: [
        {
          id: 10,
          outputItemId: 2,
          outputCount: 1,
          ingredients: [{ kind: "currency", currencyId: "karma", count: 100 }],
        },
      ],
    };
    const result = solveQuantity(karmaCatalog, 2, 2, {
      ownedCurrencies: new Map([["karma", 150]]),
      currencyValues: new Map([["karma", rational(1n, 2n)]]),
    });
    // 200 karma needed, 150 owned, 50 valued at 1/2c = 25c.
    expect(result.totalCost).toEqual(rational(25n));
    expect(result.currencySpent).toEqual([
      { currencyId: "karma", amount: rational(50n) },
    ]);
  });

  it("quantityMany shares one owned inventory across targets", () => {
    // Own 4 Ore. Two targets of 1 Ingot each need 2 Ore apiece:
    // both craft from owned Ore, total 0. A third Ingot has no Ore
    // left and must buy 2 at 11 = 22. Independent quantity() calls
    // would each see the full 4 Ore and understate the third.
    const solver = createSolver(catalog, {
      ownedItems: new Map([[1, 4]]),
    });
    const results = solver.quantityMany([
      { itemId: 2, quantity: 1 },
      { itemId: 2, quantity: 1 },
      { itemId: 2, quantity: 1 },
    ]);
    expect(results.map((r) => r.totalCost)).toEqual([
      rational(0n),
      rational(0n),
      rational(22n),
    ]);
    expect(results[2]?.shoppingList).toEqual([
      { itemId: 1, quantity: 2, unitPrice: 11n, totalCost: 22n },
    ]);
    // The solver's user context is not mutated: a fresh quantity()
    // still sees the original owned stack.
    expect(solver.quantity(2, 1).totalCost).toEqual(rational(0n));
  });

  it("quantityMany shares owned currency balances across targets", () => {
    const karmaCatalog: Catalog = {
      prices: new Map([[2, { buyPrice: 1000n, sellPrice: 1200n }]]),
      recipes: [
        {
          id: 10,
          outputItemId: 2,
          outputCount: 1,
          ingredients: [{ kind: "currency", currencyId: "karma", count: 100 }],
        },
      ],
    };
    const solver = createSolver(karmaCatalog, {
      ownedCurrencies: new Map([["karma", 150]]),
      currencyValues: new Map([["karma", rational(1n, 2n)]]),
    });
    const [first, second] = solver.quantityMany([
      { itemId: 2, quantity: 1 },
      { itemId: 2, quantity: 1 },
    ]);
    // First spends 100 owned karma (free); second has 50 owned left,
    // 50 valued at 1/2c = 25c.
    expect(first?.totalCost).toEqual(rational(0n));
    expect(second?.totalCost).toEqual(rational(25n));
    expect(second?.currencySpent).toEqual([
      { currencyId: "karma", amount: rational(50n) },
    ]);
  });

  it("quantity zero is free; negative throws", () => {
    expect(solveQuantity(catalog, 2, 0).totalCost).toEqual(rational(0n));
    expect(() => solveQuantity(catalog, 2, -1)).toThrow(RangeError);
  });
});

describe("solver invariants (seeded pseudo-random catalogs)", () => {
  // Deterministic LCG so failures reproduce.
  function rng(seed: number) {
    let state = seed;
    return () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
  }

  function randomCatalog(seed: number, scale = 1): Catalog {
    const rand = rng(seed);
    const prices = new Map();
    for (let id = 1; id <= 30; id++) {
      const buy = Math.floor(rand() * 500 * scale);
      prices.set(id, {
        buyPrice: BigInt(buy),
        sellPrice: BigInt(buy + Math.floor(rand() * 100 * scale)),
      });
    }
    const recipes = [];
    for (let id = 11; id <= 30; id++) {
      // Ingredients only from lower ids: acyclic by construction.
      const ingredients = [
        1 + Math.floor(rand() * (id - 1)),
        1 + Math.floor(rand() * (id - 1)),
      ].map((itemId) => ({
        kind: "item" as const,
        itemId,
        count: 1 + Math.floor(rand() * 3),
      }));
      recipes.push({
        id: 100 + id,
        outputItemId: id,
        outputCount: 1 + Math.floor(rand() * 3),
        ingredients,
      });
    }
    return { prices, recipes };
  }

  it("unit cost never exceeds direct buy price and is never negative", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const cat = randomCatalog(seed);
      const solver = createSolver(cat);
      for (let id = 1; id <= 30; id++) {
        const result = solver.unitCost(id);
        const buy = priceToBuy(cat.prices.get(id), "buy-order");
        if (buy !== null) {
          expect(result.feasible).toBe(true);
          expect(result.unitCost!.numerator).toBeGreaterThanOrEqual(0n);
          // cost <= buy, compared exactly: num/den <= buy
          expect(result.unitCost!.numerator).toBeLessThanOrEqual(
            buy * result.unitCost!.denominator,
          );
        }
      }
    }
  });

  it("cost is monotonic in ingredient prices", () => {
    for (let seed = 1; seed <= 10; seed++) {
      const base = createSolver(randomCatalog(seed));
      const dearer = createSolver(randomCatalog(seed, 2));
      for (let id = 1; id <= 30; id++) {
        const a = base.unitCost(id).unitCost;
        const b = dearer.unitCost(id).unitCost;
        if (a && b) {
          expect(b.numerator * a.denominator).toBeGreaterThanOrEqual(
            a.numerator * b.denominator,
          );
        }
      }
    }
  });
});

describe("solver scale", () => {
  it("deep chains solve and share breakdown subtrees", () => {
    const n = 200;
    const prices = new Map([[1, { buyPrice: 10n, sellPrice: 20n }]]);
    const recipes = [];
    for (let id = 2; id <= n; id++) {
      prices.set(id, { buyPrice: 100000n, sellPrice: 200000n });
      recipes.push({
        id: 1000 + id,
        outputItemId: id,
        outputCount: 1,
        ingredients: [
          { kind: "item" as const, itemId: id - 1, count: 1 },
          { kind: "item" as const, itemId: 1, count: 1 },
        ],
      });
    }
    const solver = createSolver({ prices, recipes });
    const top = solver.unitCost(n);
    // Each level adds one ore at buy-order 11c; base ore is 11c.
    expect(top.unitCost).toEqual(rational(BigInt(11 * n)));
    // Unscaled ingredient subtree is shared, not copied (linear solveAll).
    expect(top.breakdown.ingredients[0]).toBe(solver.unitCost(n - 1).breakdown);
  });
});
