import {
  appState,
  computedCosts,
  containerDrops,
  exchangeRates,
  exchangeRecipes,
  frontPageRankings,
  forgeIngredients,
  forgeRecipes,
  items,
  priceHistory,
  pricesCurrent,
  recipeIngredients,
  recipes,
  salvageEntries,
  vendorOffers,
  jobRuns,
  type Db,
} from "@gw2-tools/db";
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  computeAll,
  computeCosts,
  computeFrontPage,
  computeSalvage,
  replaceMaterialization,
} from "./jobs/compute.js";
import { runJob } from "./runner.js";
import {
  denyingLock,
  fakeContext,
  freshDb,
  grantingLock,
  seedCurrencies,
} from "./test-utils.js";

export const NOW = new Date("2026-12-20T12:00:00.000Z");

/**
 * Hand-computed fixture catalog. Key numbers (buy-order = buy+1,
 * list = sell-1 net of 5%+10% fees rounded up):
 *  - Ore (1): buy 90/sell 120 -> acquire 91, sell value 101.
 *  - Ingot (2): 3 ore = 273 craft; buy 351; sell value 339; profit 66.
 *  - Steel (3): 2 ingot + 1 ore = 637 craft; sell value 679.
 *  - Widget (4): 10 laurel vendor; sell value 509, so laurel is worth
 *    509/10 via this offer (beats trinket 41/laurel and the exchange
 *    recipe). Vendor cost 509 > buy 501, so method is buy.
 *  - Herb (6): 100 karma -> 2 herbs; sell value 33, so karma is worth
 *    66/100 = 33/50 (beats 100 karma -> 1 laurel = 509/1000 each).
 *  - Tonic (7): herb 31 + 100 karma (66) = 97 craft; sell value 169.
 *  - Forge output (9): 2 ore + 1 ingot = 455 forge; sell value 594.
 *  - Dust (18): 1 ore -> 2 dust = 91/2 per unit; sell value 67.
 *  - Shard item (17): recipe needs unpriced spirit shards -> buy.
 *  - Relic (15): nothing -> unavailable.
 */
export async function seedFixtureCatalog(db: Db): Promise<void> {
  await seedCurrencies(db);
  const item = (
    id: number,
    name: string,
    extra: Partial<typeof items.$inferInsert> = {},
  ) => ({
    id,
    name,
    type: "CraftingMaterial",
    rarity: "Fine",
    vendorValue: 5,
    tradable: true,
    ...extra,
  });
  await db.insert(items).values([
    item(1, "Iron Ore"),
    item(2, "Iron Ingot"),
    item(3, "Steel Ingot"),
    item(4, "Vendor Widget"),
    item(5, "Laurel Trinket"),
    item(6, "Karma Herb"),
    item(7, "Karma Tonic"),
    item(8, "Gem Trinket"),
    item(9, "Forge Output"),
    item(10, "Container Bag", { type: "Container" }),
    item(11, "Salvage Rare", { type: "Armor", rarity: "Rare" }),
    item(12, "Glob of Ectoplasm"),
    item(13, "Delta Up"),
    item(14, "Delta Down"),
    item(15, "Unavailable Relic", { tradable: false, vendorValue: 0 }),
    item(17, "Shard Item"),
    item(18, "Refined Dust"),
    item(19, "Deep Craft"),
    item(20, "Salvage Kit", {
      type: "Salvage",
      details: { type: "Salvage", charges: 250 },
    }),
  ]);
  const price = (
    itemId: number,
    buyPrice: number,
    sellPrice: number,
    sellQuantity = 100,
  ) => ({
    itemId,
    buyPrice,
    buyQuantity: 100,
    sellPrice,
    sellQuantity,
    updatedAt: NOW,
  });
  await db.insert(pricesCurrent).values([
    price(1, 90, 120),
    price(2, 350, 400),
    price(3, 700, 800),
    price(4, 500, 600),
    price(5, 40, 50),
    price(6, 30, 40),
    price(7, 150, 200),
    price(8, 350, 450, 5), // thin sell book: spread ranking excludes it
    price(9, 600, 700),
    price(10, 200, 250),
    price(11, 200, 260),
    price(12, 180, 220),
    price(13, 400, 500),
    price(14, 150, 200),
    price(17, 500, 600),
    price(18, 60, 80),
    price(19, 900, 1000),
    price(20, 900, 1000),
  ]);
  await db.insert(recipes).values([
    { id: 10, type: "Refinement", outputItemId: 2, outputCount: 1 },
    { id: 11, type: "Refinement", outputItemId: 3, outputCount: 1 },
    { id: 12, type: "Refinement", outputItemId: 7, outputCount: 1 },
    { id: 13, type: "Refinement", outputItemId: 17, outputCount: 1 },
    { id: 14, type: "Refinement", outputItemId: 18, outputCount: 2 },
    { id: 15, type: "Refinement", outputItemId: 19, outputCount: 1 },
  ]);
  await db.insert(recipeIngredients).values([
    { recipeId: 10, position: 0, itemId: 1, count: 3 },
    { recipeId: 11, position: 0, itemId: 2, count: 2 },
    { recipeId: 11, position: 1, itemId: 1, count: 1 },
    { recipeId: 12, position: 0, itemId: 6, count: 1 },
    { recipeId: 12, position: 1, currencyId: "karma", count: 100 },
    { recipeId: 13, position: 0, itemId: 1, count: 1 },
    { recipeId: 13, position: 1, currencyId: "spirit-shard", count: 1 },
    { recipeId: 14, position: 0, itemId: 1, count: 1 },
    { recipeId: 15, position: 0, itemId: 3, count: 1 },
  ]);
  const forge = await db
    .insert(forgeRecipes)
    .values({ outputItemId: 9, outputCount: 1, source: "wiki" })
    .returning({ id: forgeRecipes.id });
  await db.insert(forgeIngredients).values([
    { forgeRecipeId: forge[0]?.id as number, position: 0, itemId: 1, count: 2 },
    { forgeRecipeId: forge[0]?.id as number, position: 1, itemId: 2, count: 1 },
  ]);
  // Invalid forge recipe (zero output): excluded and reported.
  await db
    .insert(forgeRecipes)
    .values({ outputItemId: 15, outputCount: 0, source: "wiki" });
  await db.insert(vendorOffers).values([
    { itemId: 4, currencyId: "laurel", costAmount: 10, quantity: 1 },
    { itemId: 5, currencyId: "laurel", costAmount: 1, quantity: 1 },
    { itemId: 6, currencyId: "karma", costAmount: 100, quantity: 2 },
    { itemId: 8, currencyId: "gem", costAmount: 2, quantity: 1 },
    { itemId: 15, currencyId: null, costAmount: 10, quantity: 1 },
  ]);
  await db.insert(exchangeRecipes).values([
    {
      name: "Laurel to trinket",
      inputs: [{ kind: "currency", currencyId: "laurel", count: 1 }],
      outputs: [{ kind: "item", itemId: 5, count: 1 }],
    },
    {
      name: "Karma to laurel",
      inputs: [{ kind: "currency", currencyId: "karma", count: 100 }],
      outputs: [{ kind: "currency", currencyId: "laurel", count: 1 }],
    },
    {
      name: "Broken exchange",
      inputs: [{ bogus: true }],
      outputs: [{ kind: "item", itemId: 5, count: 1 }],
    },
  ]);
  await db.insert(exchangeRates).values([
    {
      pair: "gems_to_gold",
      quantity: 800,
      coinsPerGem: 200,
      recordedAt: NOW,
    },
    {
      pair: "gold_to_gems",
      quantity: 1_000_000,
      coinsPerGem: 300,
      recordedAt: NOW,
    },
  ]);
  await db.insert(containerDrops).values([
    {
      containerItemId: 10,
      dropItemId: 2,
      averageCount: 0.5,
      sampleSize: 1000,
      source: "wiki",
    },
    {
      containerItemId: 10,
      dropItemId: 1,
      averageCount: 2,
      sampleSize: 1000,
      source: "wiki",
    },
    {
      containerItemId: 10,
      currencyId: "karma",
      averageCount: 10,
      sampleSize: 1000,
      source: "wiki",
    },
  ]);
  await db.insert(salvageEntries).values([
    {
      itemId: 11,
      kitItemId: 20,
      resultItemId: 12,
      averageCount: 0.9,
      sampleSize: 500,
      source: "curated",
    },
    {
      itemId: 11,
      kitItemId: 20,
      resultItemId: 1,
      averageCount: 1,
      sampleSize: 500,
      source: "curated",
    },
  ]);
  const daily = (itemId: number, sellPrice: number) => ({
    itemId,
    resolution: "daily",
    bucketStart: new Date("2026-12-13T00:00:00.000Z"),
    buyPrice: sellPrice - 20,
    sellPrice,
    buyQuantity: 100,
    sellQuantity: 100,
  });
  await db
    .insert(priceHistory)
    .values([daily(1, 100), daily(2, 500), daily(13, 250), daily(14, 400)]);
  await db.insert(appState).values({
    key: "prices_last_full_cycle_at",
    value: NOW.toISOString(),
    updatedAt: NOW,
  });
}

async function computedById(db: Db) {
  const rows = await db
    .select()
    .from(computedCosts)
    .orderBy(asc(computedCosts.itemId));
  return new Map(rows.map((row) => [row.itemId, row]));
}

describe("compute-costs", () => {
  it("materializes hand-computed costs with shallow breakdowns", async () => {
    const db = await freshDb();
    await seedFixtureCatalog(db);
    const ctx = fakeContext(db, { now: () => NOW });
    const outcome = await runJob(
      "compute-costs",
      computeCosts,
      ctx,
      {},
      grantingLock,
      "compute",
    );
    expect(outcome.status).toBe("success");
    if (outcome.status !== "success") throw new Error("expected success");
    expect(outcome.rowsProcessed).toBe(19);
    expect(outcome.details).toMatchObject({
      provisional: false,
      unpricedCurrencies: ["spirit-shard"],
      currencyValues: {
        coin: { copperPerUnit: "1" },
        gem: { copperPerUnit: "200" },
        karma: { copperPerUnit: "33/50" },
        laurel: { copperPerUnit: "509/10" },
      },
    });

    const byId = await computedById(db);
    expect(byId.get(2)).toMatchObject({
      method: "craft",
      recipeId: 10,
      costToCraft: 273,
      directBuy: 351,
      sellValue: 339,
      profit: 66,
      computedAt: NOW,
    });
    const ingotBreakdown = byId.get(2)?.breakdown as {
      ingredients: Record<string, unknown>[];
      alternatives: unknown[];
    };
    expect(ingotBreakdown.ingredients).toHaveLength(1);
    expect(ingotBreakdown.ingredients[0]).toMatchObject({
      itemId: 1,
      method: "buy",
      quantity: { numerator: "3", denominator: "1" },
      totalCost: { numerator: "273", denominator: "1" },
    });
    // Shallow: direct ingredients carry no nested tree.
    expect(ingotBreakdown.ingredients[0]).not.toHaveProperty("ingredients");

    expect(byId.get(3)).toMatchObject({
      method: "craft",
      recipeId: 11,
      costToCraft: 637,
      profit: 42,
    });
    // Deep craft: only the direct steel ingredient is stored.
    const deep = byId.get(19)?.breakdown as {
      ingredients: { itemId: number }[];
    };
    expect(deep.ingredients.map((node) => node.itemId)).toEqual([3]);

    // Laurel valued at 509/10 makes the widget vendor branch 509,
    // so buying at 501 wins; no craft recipe exists.
    expect(byId.get(4)).toMatchObject({
      method: "buy",
      recipeId: null,
      costToCraft: null,
      directBuy: 501,
      sellValue: 509,
      profit: null,
    });
    expect(byId.get(7)).toMatchObject({
      method: "craft",
      recipeId: 12,
      costToCraft: 97,
      profit: 72,
    });
    // Forge winner: recipe_id stays null (FK is recipes), forge id
    // and exact cost are in the breakdown; profit column is
    // craft-specific, acquisition profit is in the breakdown.
    expect(byId.get(9)).toMatchObject({
      method: "forge",
      recipeId: null,
      costToCraft: null,
      sellValue: 594,
      profit: null,
    });
    expect(byId.get(9)?.breakdown).toMatchObject({
      unitCost: { numerator: "455", denominator: "1" },
      acquisitionProfit: { numerator: "139", denominator: "1" },
    });
    expect(
      (byId.get(9)?.breakdown as { forgeRecipeId?: number }).forgeRecipeId,
    ).toBeGreaterThan(0);

    // Multi-output exact fraction, rounded half up in columns.
    expect(byId.get(18)).toMatchObject({ costToCraft: 46, profit: 22 });
    expect(byId.get(18)?.breakdown).toMatchObject({
      craftCost: { numerator: "91", denominator: "2" },
      profit: { numerator: "43", denominator: "2" },
    });

    // Unpriced spirit shards make the craft branch infeasible.
    expect(byId.get(17)).toMatchObject({ method: "buy", costToCraft: null });
    const shardAlternatives = (
      byId.get(17)?.breakdown as {
        alternatives: { method: string; reason?: string }[];
      }
    ).alternatives;
    expect(
      shardAlternatives.find((alt) => alt.method === "craft")?.reason,
    ).toContain("unpriced currency spirit-shard");

    expect(byId.get(15)).toMatchObject({
      method: "unavailable",
      costToCraft: null,
      directBuy: null,
      sellValue: null,
    });

    // job_runs + freshness metadata.
    const runs = await db.select().from(jobRuns);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      jobName: "compute-costs",
      status: "success",
      rowsProcessed: 19,
    });
    const metadata = await db
      .select()
      .from(appState)
      .where(eq(appState.key, "compute:costs:metadata"));
    expect(metadata[0]?.value).toMatchObject({
      provisional: false,
      priceAsOf: NOW.toISOString(),
      pricesLastFullCycleAt: NOW.toISOString(),
    });
    const lastSuccess = await db
      .select()
      .from(appState)
      .where(eq(appState.key, "job:compute-costs:last_success_at"));
    expect(lastSuccess[0]?.value).toBe(NOW.toISOString());
  });

  it("is idempotent and picks up price changes on re-run", async () => {
    const db = await freshDb();
    await seedFixtureCatalog(db);
    const ctx = fakeContext(db, { now: () => NOW });
    await computeCosts(ctx, {});
    const first = await db
      .select()
      .from(computedCosts)
      .orderBy(asc(computedCosts.itemId));
    await computeCosts(ctx, {});
    const second = await db
      .select()
      .from(computedCosts)
      .orderBy(asc(computedCosts.itemId));
    expect(second).toEqual(first);

    // Ore triples: ingot craft (3*191=573) loses to buying (351).
    await db
      .update(pricesCurrent)
      .set({ buyPrice: 190 })
      .where(eq(pricesCurrent.itemId, 1));
    await computeCosts(ctx, {});
    const byId = await computedById(db);
    expect(byId.get(2)).toMatchObject({ method: "buy", costToCraft: 573 });
  });

  it("cold start: empty DB and priceless catalog succeed provisionally", async () => {
    const empty = await freshDb();
    const emptyResult = await computeCosts(
      fakeContext(empty, { now: () => NOW }),
      {},
    );
    expect(emptyResult.rowsProcessed).toBe(0);
    expect(emptyResult.details).toMatchObject({
      provisional: true,
      provisionalReasons: expect.arrayContaining([
        "empty-catalog",
        "no-prices",
        "price-cycle-incomplete",
        "exchange-missing",
      ]),
    });
    expect(await empty.select().from(computedCosts)).toHaveLength(0);

    const db = await freshDb();
    await db
      .insert(items)
      .values({ id: 1, name: "Ore", type: "CraftingMaterial" });
    const result = await computeCosts(fakeContext(db, { now: () => NOW }), {});
    expect(result.rowsProcessed).toBe(1);
    const byId = await computedById(db);
    expect(byId.get(1)?.method).toBe("unavailable");
    expect(byId.get(1)?.breakdown).toMatchObject({ provisional: true });
  });

  it("replace is atomic: a failing write keeps the old materialization", async () => {
    const db = await freshDb();
    await db.insert(items).values({ id: 1, name: "Ore", type: "T" });
    await db.insert(computedCosts).values({
      itemId: 1,
      method: "buy",
      costToCraft: 10,
      computedAt: NOW,
    });
    await expect(
      replaceMaterialization(db, {
        computedCostRows: [
          {
            itemId: 999, // FK violation mid-transaction
            recipeId: null,
            method: "buy",
            costToCraft: 1,
            directBuy: 1,
            sellValue: null,
            profit: null,
            breakdown: {},
            computedAt: NOW,
          },
        ],
        metadataKey: "compute:costs:metadata",
        metadata: { version: 1 },
        computedAt: NOW,
      }),
    ).rejects.toThrow();
    const rows = await db.select().from(computedCosts);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.costToCraft).toBe(10);
    expect(
      await db
        .select()
        .from(appState)
        .where(eq(appState.key, "compute:costs:metadata")),
    ).toHaveLength(0);
  });

  it("records skipped when the shared compute lock is held", async () => {
    const db = await freshDb();
    const outcome = await runJob(
      "compute-costs",
      computeCosts,
      fakeContext(db, { now: () => NOW }),
      {},
      denyingLock,
      "compute",
    );
    expect(outcome.status).toBe("skipped");
    const runs = await db.select().from(jobRuns);
    expect(runs[0]).toMatchObject({
      jobName: "compute-costs",
      status: "skipped",
    });
  });
});

describe("compute-salvage (EV rankings)", () => {
  it("materializes salvage/container/forge profit rankings", async () => {
    const db = await freshDb();
    await seedFixtureCatalog(db);
    // Stale rows: EV categories are replaced, other categories kept.
    await db.insert(frontPageRankings).values([
      {
        category: "salvage-profit",
        rank: 1,
        itemId: 1,
        metric: 999,
        computedAt: NOW,
      },
      {
        category: "spread-profit",
        rank: 1,
        itemId: 1,
        metric: 10,
        computedAt: NOW,
      },
    ]);
    const result = await computeSalvage(
      fakeContext(db, { now: () => NOW }),
      {},
    );
    expect(result.rowsProcessed).toBe(3);

    const rows = await db
      .select()
      .from(frontPageRankings)
      .orderBy(asc(frontPageRankings.category), asc(frontPageRankings.rank));
    const byCategory = new Map(rows.map((row) => [row.category, row]));
    // Bag EV: 0.5*339 + 2*101 + 10*(33/50) = 378.1; cost 201.
    expect(byCategory.get("container-profit")).toMatchObject({
      rank: 1,
      itemId: 10,
    });
    expect(byCategory.get("container-profit")?.metric).toBeCloseTo(177.1, 6);
    // Forge: sell value 594 - ingredient cost 455.
    expect(byCategory.get("forge-profit")).toMatchObject({
      rank: 1,
      itemId: 9,
      metric: 139,
    });
    // Salvage: 0.9*186 + 101 - 901/250 kit - 201 item = 63.796.
    expect(byCategory.get("salvage-profit")).toMatchObject({
      rank: 1,
      itemId: 11,
    });
    expect(byCategory.get("salvage-profit")?.metric).toBeCloseTo(63.796, 6);
    // Front-page category untouched by the EV-scoped replace.
    expect(byCategory.get("spread-profit")?.metric).toBe(10);
  });

  it("resolves duplicate yield sources instead of double-counting", async () => {
    const db = await freshDb();
    await seedFixtureCatalog(db);
    // Same drops/results as the fixture, from a second source with
    // the same values: EV must stay at the single-source numbers.
    await db.insert(containerDrops).values([
      {
        containerItemId: 10,
        dropItemId: 2,
        averageCount: 0.5,
        sampleSize: 2000,
        source: "curated-2026",
        observedAt: new Date("2026-07-01T00:00:00.000Z"),
      },
      {
        containerItemId: 10,
        dropItemId: 1,
        averageCount: 2,
        sampleSize: 2000,
        source: "curated-2026",
        observedAt: new Date("2026-07-01T00:00:00.000Z"),
      },
      {
        containerItemId: 10,
        currencyId: "karma",
        averageCount: 10,
        sampleSize: 2000,
        source: "curated-2026",
        observedAt: new Date("2026-07-01T00:00:00.000Z"),
      },
    ]);
    await db.insert(salvageEntries).values([
      {
        itemId: 11,
        kitItemId: 20,
        resultItemId: 12,
        averageCount: 0.9,
        sampleSize: 2000,
        source: "curated-2026",
        observedAt: new Date("2026-07-01T00:00:00.000Z"),
      },
      {
        itemId: 11,
        kitItemId: 20,
        resultItemId: 1,
        averageCount: 1,
        sampleSize: 2000,
        source: "curated-2026",
        observedAt: new Date("2026-07-01T00:00:00.000Z"),
      },
    ]);
    await computeSalvage(fakeContext(db, { now: () => NOW }), {});
    const rows = await db.select().from(frontPageRankings);
    const byCategory = new Map(rows.map((row) => [row.category, row]));
    expect(byCategory.get("container-profit")?.metric).toBeCloseTo(177.1, 6);
    expect(byCategory.get("salvage-profit")?.metric).toBeCloseTo(63.796, 6);
  });

  it("expands generic salvage, excludes unpriced/unknown-kit groups", async () => {
    const db = await freshDb();
    await seedFixtureCatalog(db);
    await db.insert(items).values([
      {
        id: 21,
        name: "Cheap Rare Armor",
        type: "Armor",
        rarity: "Rare",
        tradable: true,
      },
      { id: 22, name: "Mystery Bag", type: "Container", tradable: true },
    ]);
    await db.insert(pricesCurrent).values([
      {
        itemId: 21,
        buyPrice: 10,
        buyQuantity: 100,
        sellPrice: 20,
        sellQuantity: 100,
        updatedAt: NOW,
      },
      {
        itemId: 22,
        buyPrice: 10,
        buyQuantity: 100,
        sellPrice: 20,
        sellQuantity: 100,
        updatedAt: NOW,
      },
    ]);
    await db.insert(salvageEntries).values([
      // Generic Armor/Rare: 2 ore EV 202 - kit 901/250 - item 11.
      {
        itemType: "Armor",
        rarity: "Rare",
        kitItemId: 20,
        resultItemId: 1,
        averageCount: 2,
        source: "generic",
      },
      // Kit item 1 has no details.charges: group skipped, not assumed.
      {
        itemId: 13,
        kitItemId: 1,
        resultItemId: 1,
        averageCount: 5,
        source: "curated",
      },
    ]);
    await db.insert(containerDrops).values([
      // Unpriced relic drop poisons the group despite the ore.
      {
        containerItemId: 22,
        dropItemId: 15,
        averageCount: 1,
        source: "wiki",
      },
      {
        containerItemId: 22,
        dropItemId: 1,
        averageCount: 10,
        source: "wiki",
      },
    ]);

    const result = await computeSalvage(
      fakeContext(db, { now: () => NOW }),
      {},
    );
    const salvage = await db
      .select()
      .from(frontPageRankings)
      .where(eq(frontPageRankings.category, "salvage-profit"))
      .orderBy(asc(frontPageRankings.rank));
    expect(salvage.map((row) => row.itemId)).toEqual([21, 11]);
    expect(salvage[0]?.metric).toBeCloseTo(202 - 901 / 250 - 11, 6);
    const containers = await db
      .select()
      .from(frontPageRankings)
      .where(eq(frontPageRankings.category, "container-profit"));
    expect(containers.map((row) => row.itemId)).toEqual([10]);
    expect(result.details).toMatchObject({
      evStats: {
        salvageKitUsesUnknownGroups: 1,
        containerUnpricedGroups: 1,
      },
    });
  });

  it("cold start: empty DB yields empty categories, success", async () => {
    const db = await freshDb();
    const result = await computeSalvage(
      fakeContext(db, { now: () => NOW }),
      {},
    );
    expect(result.rowsProcessed).toBe(0);
    expect(result.details).toMatchObject({ provisional: true });
    expect(await db.select().from(frontPageRankings)).toHaveLength(0);
  });
});

describe("compute-front-page", () => {
  it("materializes spread/craft/delta rankings in order", async () => {
    const db = await freshDb();
    await seedFixtureCatalog(db);
    await db.insert(frontPageRankings).values({
      category: "salvage-profit",
      rank: 1,
      itemId: 11,
      metric: 63.796,
      computedAt: NOW,
    });
    const result = await computeFrontPage(
      fakeContext(db, { now: () => NOW }),
      {},
    );
    expect(result.details).toMatchObject({ provisional: false });

    const rows = await db
      .select()
      .from(frontPageRankings)
      .orderBy(asc(frontPageRankings.category), asc(frontPageRankings.rank));
    const ids = (category: string) =>
      rows.filter((row) => row.category === category).map((row) => row.itemId);
    // Gem trinket (8) has the best raw spread but a 5-unit sell book.
    expect(ids("spread-profit")).toEqual([
      13, 11, 7, 14, 1, 10, 4, 17, 18, 12, 6,
    ]);
    expect(ids("spread-roi")).toEqual([7, 14, 1, 18, 11, 13, 10, 12, 4, 17]);
    expect(ids("craft-profit")).toEqual([19, 7, 2, 3, 18]);
    // Dust craft ROI basis 91/2 < 50c guard: excluded from ROI only.
    expect(ids("craft-roi")).toEqual([7, 19, 2, 3]);
    expect(ids("delta-up")).toEqual([13, 1]);
    expect(ids("delta-down")).toEqual([14, 2]);
    const metric = (category: string, rank: number) =>
      rows.find((row) => row.category === category && row.rank === rank)
        ?.metric;
    expect(metric("spread-profit", 1)).toBe(23);
    expect(metric("craft-profit", 1)).toBe(212);
    // Delta metrics are fractions (1 = +100%, -0.5 = -50%), matching
    // the ROI categories; the web tier formats them as such.
    expect(metric("delta-up", 1)).toBeCloseTo(1, 10);
    expect(metric("delta-down", 1)).toBeCloseTo(-0.5, 10);
    // EV category untouched by the front-page-scoped replace.
    expect(ids("salvage-profit")).toEqual([11]);
  });

  it("cold start: empty DB yields no rankings, success", async () => {
    const db = await freshDb();
    const result = await computeFrontPage(
      fakeContext(db, { now: () => NOW }),
      {},
    );
    expect(result.rowsProcessed).toBe(0);
    expect(result.details).toMatchObject({ provisional: true });
  });
});

describe("compute-all", () => {
  it("materializes every scope from one snapshot, idempotently", async () => {
    const db = await freshDb();
    await seedFixtureCatalog(db);
    await db.insert(frontPageRankings).values({
      category: "obsolete-category",
      rank: 1,
      itemId: 1,
      metric: 1,
      computedAt: NOW,
    });
    const ctx = fakeContext(db, { now: () => NOW });
    const outcome = await runJob(
      "compute-all",
      computeAll,
      ctx,
      {},
      grantingLock,
      "compute",
    );
    expect(outcome.status).toBe("success");
    if (outcome.status !== "success") throw new Error("expected success");
    // 19 computed costs + 37 rankings (3 EV + 34 front-page).
    expect(outcome.rowsProcessed).toBe(56);
    expect(outcome.details).toMatchObject({
      provisional: false,
      counts: { computedCosts: 19, rankings: 37 },
    });

    const costs = await db
      .select()
      .from(computedCosts)
      .orderBy(asc(computedCosts.itemId));
    const rankings = await db
      .select()
      .from(frontPageRankings)
      .orderBy(asc(frontPageRankings.category), asc(frontPageRankings.rank));
    expect(costs).toHaveLength(19);
    expect(rankings).toHaveLength(37);
    expect(rankings.some((row) => row.category === "obsolete-category")).toBe(
      false,
    );
    const categories = [...new Set(rankings.map((row) => row.category))].sort();
    expect(categories).toEqual([
      "container-profit",
      "craft-profit",
      "craft-roi",
      "delta-down",
      "delta-up",
      "forge-profit",
      "salvage-profit",
      "spread-profit",
      "spread-roi",
    ]);
    const metadata = await db
      .select()
      .from(appState)
      .where(eq(appState.key, "compute:metadata"));
    expect(metadata[0]?.value).toMatchObject({
      provisional: false,
      computedAt: NOW.toISOString(),
    });

    // Idempotent re-run at the same clock: identical materialization.
    await computeAll(ctx, {});
    expect(
      await db.select().from(computedCosts).orderBy(asc(computedCosts.itemId)),
    ).toEqual(costs);
    expect(
      await db
        .select()
        .from(frontPageRankings)
        .orderBy(asc(frontPageRankings.category), asc(frontPageRankings.rank)),
    ).toEqual(rankings);
  });

  it("cold start: empty DB succeeds with provisional metadata", async () => {
    const db = await freshDb();
    const result = await computeAll(fakeContext(db, { now: () => NOW }), {});
    expect(result.rowsProcessed).toBe(0);
    expect(result.details).toMatchObject({ provisional: true });
    const metadata = await db
      .select()
      .from(appState)
      .where(eq(appState.key, "compute:metadata"));
    expect(metadata[0]?.value).toMatchObject({ provisional: true });
  });
});
