import { describe, expect, it } from "vitest";

import { EMPTY_CURRENCIES, getCurrencies } from "@/server/currencies";
import { freshEmptyDb, freshSeededDb } from "@/test-utils";

/**
 * Seeded fixture (test-utils): coin/karma/laurel/gem currencies, a
 * vendor selling Iron Ingot for 500 karma, an exchange recipe turning
 * 1 laurel into 2 Iron Ore, and a 200c-per-gem selling quote. Iron
 * Ingot lists at 500c (net 424c after fees), Iron Ore at 120c (net
 * 101c: list 119c, fees 6c + 12c).
 */
describe("getCurrencies (pglite fixture)", () => {
  it("prices each currency by its best route and shows the steps", async () => {
    const data = await getCurrencies(await freshSeededDb());
    const byId = new Map(data.currencies.map((row) => [row.currencyId, row]));

    // Gem: straight through the selling quote.
    expect(byId.get("gem")?.copperPerUnit).toBe(200);
    expect(byId.get("gem")?.steps).toHaveLength(1);
    expect(byId.get("gem")?.steps[0]?.label).toContain("gem exchange");

    // Laurel: 1 -> 2 Iron Ore -> sell each for 101c net = 202c. The
    // merchant exit (3c vendor value) must not win.
    const laurel = byId.get("laurel")!;
    expect(laurel.copperPerUnit).toBe(202);
    expect(laurel.steps.map((step) => step.kind)).toEqual([
      "exchange",
      "trading-post",
    ]);
    expect(laurel.steps[0]).toMatchObject({
      fromLabel: "Laurel",
      toLabel: "Iron Ore",
      inputAmount: 1,
      outputAmount: 2,
    });
    expect(laurel.steps[1]?.amountOutPerUnit).toBe(202);

    // Karma: 500 -> 1 Iron Ingot -> 424c net, so 0.848c per karma.
    const karma = byId.get("karma")!;
    expect(karma.copperPerUnit).toBeCloseTo(424 / 500, 10);
    expect(karma.steps.map((step) => step.kind)).toEqual([
      "vendor",
      "trading-post",
    ]);
    expect(karma.steps[0]?.label).toBe("Buy from Test Vendor");
    expect(karma.outgoingRoutes).toBe(1);

    // Coin is copper by definition, never inflated by shopping loops.
    expect(byId.get("coin")?.copperPerUnit).toBe(1);

    // Priced first, best value first.
    expect(data.currencies.map((row) => row.currencyId)).toEqual([
      "laurel",
      "gem",
      "coin",
      "karma",
    ]);
    expect(data.pricedCount).toBe(4);
    expect(data.unpricedNames).toEqual([]);
    expect(data.edgeCounts.vendor).toBe(1);
    expect(data.edgeCounts.exchange).toBe(2); // recipe + gem quote
    expect(data.skippedExchangeRecipes).toBe(0);
    expect(data.hasWikiRoutes).toBe(true);
    // No cap data exists yet; that must read as unknown, not capped.
    expect(karma.hasKnownCap).toBe(false);
    expect(karma.limitingCap).toBeNull();
  });

  it("empty database yields an empty, renderable result", async () => {
    const data = await getCurrencies(await freshEmptyDb());
    expect(data.currencies).toEqual([]);
    expect(data.pricedCount).toBe(0);
    expect(data.unpricedNames).toEqual([]);
  });

  it("no database yields the empty state instead of throwing", async () => {
    expect(await getCurrencies(null)).toEqual(EMPTY_CURRENCIES);
  });
});
