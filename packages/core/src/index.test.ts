import { describe, expect, it } from "vitest";
import * as core from "./index.js";

describe("core public API", () => {
  it("exports the solver, EV, currency, and market surface", () => {
    for (const name of [
      "createSolver",
      "solveUnitCost",
      "solveQuantity",
      "netProceeds",
      "formatCopper",
      "forgeExpectedValue",
      "salvageExpectedValue",
      "containerExpectedValue",
      "valueCurrencies",
      "gemsToCoins",
      "spread",
      "delta",
      "rankByMetric",
      "rational",
    ] as const) {
      expect(typeof core[name]).toBe("function");
    }
  });

  it("end-to-end: solve, value, and profit agree", () => {
    const catalog: core.Catalog = {
      prices: new Map([
        [1, { buyPrice: 10n, sellPrice: 20n }],
        [2, { buyPrice: 100n, sellPrice: 200n }],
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
    const solver = core.createSolver(catalog);
    const cost = solver.unitCost(2);
    expect(cost.unitCost).toEqual(core.rational(22n)); // 2 * (10+1)
    const profit = core.craftProfit(
      cost.unitCost!,
      catalog.prices.get(2),
      "list",
    );
    expect(profit.profit).toEqual(core.rational(147n)); // net 169 - 22
    expect(core.formatRationalCopper(profit.profit!)).toBe("1s 47c");
  });
});
