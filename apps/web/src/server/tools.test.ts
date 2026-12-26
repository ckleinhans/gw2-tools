import {
  computedCosts,
  containerContents,
  containerDrops,
  priceHistory,
  salvageEntries,
  type Db,
} from "@gw2-tools/db";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as craft } from "@/app/api/craft/route";
import { GET as batch } from "@/app/api/items/batch/route";
import { GET as tool } from "@/app/api/tools/[tool]/route";
import { solveCraftList } from "@/server/tools-craft";
import { listContainers, listSalvage } from "@/server/tools-ev";
import { searchItems } from "@/server/queries";
import {
  deltaEmptyReason,
  listDelta,
  listRecipes,
} from "@/server/tools-market";
import { freshEmptyDb, freshSeededDb } from "@/test-utils";

let currentDb: Db | null = null;

vi.mock("@/server/db", () => ({
  getDb: () => currentDb,
  resetDbCache: () => {},
}));

function request(path: string): Request {
  return new Request(`http://localhost${path}`);
}

async function toolData(path: string) {
  const name = path.split("?")[0]!.split("/").pop()!;
  const response = await tool(request(path), {
    params: Promise.resolve({ tool: name }),
  });
  return { response, body: await response.json() };
}

describe("tool API routes (pglite fixture)", () => {
  beforeAll(async () => {
    currentDb = await freshSeededDb();
  });

  it("item landing puts priced tradable items before unpriced and non-tradable", async () => {
    // Fixture: Copper Ore is tradable but unpriced and alphabetically
    // first among the priced rows; the script relic is non-tradable.
    // The old alphabetical landing led with rows whose buy/sell
    // columns were empty.
    const landing = await searchItems(currentDb, {
      q: "",
      limit: 50,
      offset: 0,
      sort: "relevance",
    });
    const names = landing.results.map((row) => row.name);
    expect(names.indexOf("Iron Ingot")).toBeLessThan(
      names.indexOf("Copper Ore"),
    );
    expect(names.indexOf("Copper Ore")).toBeLessThan(
      names.findIndex((name) => name.includes("Relic")),
    );
    expect(landing.results[0]?.sellPrice).not.toBeNull();
    // Explicit sorts are honored even with an empty query (the old
    // code silently fell back to alphabetical on the landing page).
    const bySell = await searchItems(currentDb, {
      q: "",
      limit: 50,
      offset: 0,
      sort: "sell-price",
    });
    expect(bySell.results[0]?.name).toBe("Test Salvage Kit");
    const byName = await searchItems(currentDb, {
      q: "",
      limit: 50,
      offset: 0,
      sort: "name",
    });
    const byNameNames = byName.results.map((row) => row.name);
    expect(byNameNames.indexOf("Copper Ore")).toBeLessThan(
      byNameNames.indexOf("Iron Ingot"),
    );
  });

  it("recipes filters by discipline and marks the cheapest route", async () => {
    const { response, body } = await toolData(
      "/api/tools/recipes?discipline=Weaponsmith",
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(body.data.total).toBe(1);
    expect(body.data.rows[0]).toMatchObject({
      recipeId: 2001,
      outputName: "Iron Ingot",
      profit: 121,
      costToCraft: 303,
      isCheapestRoute: true,
    });
    expect(body.data.rows[0].ingredients).toHaveLength(2);
    expect(body.freshness.status).toBe("ok");
  });

  it("recipes cheapest-only is empty until a craft route is computed", async () => {
    // Cold start / partial price cycle: computed_costs has no feasible
    // craft recipe yet (recipe_id null), so the default cheapest-only
    // view is legitimately empty while the unfiltered list still works.
    const db = await freshSeededDb();
    await db
      .update(computedCosts)
      .set({ recipeId: null, costToCraft: null, profit: null })
      .where(eq(computedCosts.itemId, 19683));
    const base = { q: "", sort: "profit" as const, limit: 50, offset: 0 };
    const cheapestOnly = await listRecipes(db, {
      ...base,
      cheapestOnly: true,
    });
    expect(cheapestOnly.total).toBe(0);
    // Recipes exist, so this empty page is a default-filter/compute
    // state, not a missing dataset; the empty state must say so.
    expect(cheapestOnly.datasetEmpty).toBe(false);
    const all = await listRecipes(db, { ...base, cheapestOnly: false });
    expect(all.total).toBe(1);
    expect(all.rows[0]).toMatchObject({
      recipeId: 2001,
      isCheapestRoute: false,
      costToCraft: null,
    });
  });

  it("recipes rejects bad discipline/sort/rating", async () => {
    for (const path of [
      "/api/tools/recipes?discipline=Nope",
      "/api/tools/recipes?sort=profit;drop",
      "/api/tools/recipes?minRating=9999",
      "/api/tools/spread?minRoi=abc",
      "/api/tools/delta?window=1y",
      "/api/tools/salvage?rarity=Mythic",
      "/api/tools/craft-everything?discipline=Nope",
    ]) {
      const { response } = await toolData(path);
      expect(response.status, path).toBe(400);
    }
    const unknown = await tool(request("/api/tools/nope"), {
      params: Promise.resolve({ tool: "nope" }),
    });
    expect(unknown.status).toBe(404);
  });

  it("spread computes flip profit with exact TP fees", async () => {
    const { body } = await toolData("/api/tools/spread?q=iron%20ingot");
    expect(body.data.total).toBe(1);
    // Buy cost 401, list 499, net 499 - 25 - 50 = 424, profit 23.
    expect(body.data.rows[0]).toMatchObject({
      itemId: 19683,
      buyCost: 401,
      listPrice: 499,
      netProceeds: 424,
      profit: 23,
      relistFee: 25,
      relistsAffordable: 0,
    });
    expect(body.data.rows[0].roi).toBeCloseTo(23 / 401, 10);
    // Iron ore spread is exactly break-even: excluded when profitable
    // (trigram search also matches Iron Ingot, so check by item id).
    const ore = await toolData("/api/tools/spread?q=iron");
    expect(
      ore.body.data.rows.some(
        (row: { itemId: number }) => row.itemId === 19699,
      ),
    ).toBe(false);
    const oreAll = await toolData("/api/tools/spread?q=iron&profitable=false");
    const oreRow = oreAll.body.data.rows.find(
      (row: { itemId: number }) => row.itemId === 19699,
    );
    expect(oreRow.profit).toBe(0);
  });

  it("spread minDemand filters thin markets", async () => {
    // Test Bag demand is 100, Iron Ingot 900.
    const thin = await toolData("/api/tools/spread?minDemand=500");
    const ids = thin.body.data.rows.map(
      (row: { itemId: number }) => row.itemId,
    );
    expect(ids).toContain(19683);
    expect(ids).not.toContain(999002);
    const all = await toolData(
      "/api/tools/spread?minDemand=0&profitable=false",
    );
    expect(
      all.body.data.rows.some(
        (row: { itemId: number }) => row.itemId === 999002,
      ),
    ).toBe(true);
  });

  it("spread minSupply filters supply-of-1 listings", async () => {
    const thin = await toolData("/api/tools/spread?minSupply=100000");
    expect(thin.body.data.rows).toHaveLength(0);
    const all = await toolData(
      "/api/tools/spread?minSupply=0&minDemand=0&profitable=false",
    );
    expect(all.body.data.rows.length).toBeGreaterThan(0);
  });

  it("delta compares against the ~7 day reference bucket", async () => {
    const { body } = await toolData("/api/tools/delta?window=7d&direction=up");
    const ingot = body.data.rows.find(
      (row: { itemId: number }) => row.itemId === 19683,
    );
    expect(ingot).toMatchObject({
      currentSellPrice: 500,
      referenceSellPrice: 400,
      absolute: 100,
    });
    expect(ingot.percent).toBeCloseTo(25, 10);
    expect(ingot.combo).toBeGreaterThan(0);
  });

  it("delta falls back to the oldest bucket while history is young", async () => {
    // Young database: only hourly buckets exist (daily buckets appear
    // after hourly ones age past a week), so no 7d reference exists.
    // The old query returned zero rows for the first week-plus.
    const db = await freshSeededDb();
    await db.delete(priceHistory);
    const now = new Date();
    await db.insert(priceHistory).values({
      itemId: 19683,
      resolution: "hourly",
      bucketStart: new Date(now.getTime() - 2 * 60 * 60 * 1000),
      buyPrice: 350,
      sellPrice: 450,
      buyQuantity: 800,
      sellQuantity: 600,
    });
    const page = await listDelta(db, {
      q: "",
      window: "7d",
      direction: "all",
      sort: "percent-desc",
      limit: 50,
      offset: 0,
      now,
    });
    expect(page.fallbackReference).toBe(true);
    expect(page.datasetEmpty).toBe(false);
    expect(page.history.oldestBucketAt).not.toBeNull();
    const ingot = page.rows.find((row) => row.itemId === 19683);
    expect(ingot).toMatchObject({
      currentSellPrice: 500,
      referenceSellPrice: 450,
      absolute: 50,
    });
  });

  it("delta explains itself when history is under an hour old", async () => {
    const db = await freshSeededDb();
    await db.delete(priceHistory);
    const now = new Date();
    await db.insert(priceHistory).values({
      itemId: 19683,
      resolution: "hourly",
      bucketStart: new Date(now.getTime() - 10 * 60 * 1000),
      buyPrice: 390,
      sellPrice: 490,
      buyQuantity: 850,
      sellQuantity: 650,
    });
    const page = await listDelta(db, {
      q: "",
      window: "7d",
      direction: "all",
      sort: "percent-desc",
      limit: 50,
      offset: 0,
      now,
    });
    expect(page.total).toBe(0);
    expect(deltaEmptyReason(page.history, now)).toBe("history-too-young");
    expect(
      deltaEmptyReason(
        { oldestBucketAt: null, newestBucketAt: null, pricedItemCount: 0 },
        now,
      ),
    ).toBe("no-history");
    expect(
      deltaEmptyReason(
        {
          oldestBucketAt: new Date(now.getTime() - 86_400_000).toISOString(),
          newestBucketAt: now.toISOString(),
          pricedItemCount: 0,
        },
        now,
      ),
    ).toBe("no-current-prices");
    expect(
      deltaEmptyReason(
        {
          oldestBucketAt: new Date(now.getTime() - 86_400_000).toISOString(),
          newestBucketAt: now.toISOString(),
          pricedItemCount: 10,
        },
        now,
      ),
    ).toBe("no-match");
  });

  it("bags EV values item and currency drops", async () => {
    const { body } = await toolData("/api/tools/bags");
    expect(body.data.total).toBe(1);
    // 2 ore x 101c + 5 karma x 2c = 212c EV; cost 150c.
    expect(body.data.rows[0]).toMatchObject({
      containerItemId: 999002,
      expectedValue: 212,
      containerCost: 150,
      profit: 62,
      unpricedDrops: 0,
      minSampleSize: 100,
      source: "wiki",
    });
    expect(body.data.rows[0].drops).toHaveLength(2);
  });

  it("unbuyable containers show EV, null profit, and sort last", async () => {
    const db = await freshSeededDb();
    // Relic is non-tradable with no computed cost; give it rich drops.
    await db.insert(containerDrops).values({
      containerItemId: 999001,
      dropItemId: 19699,
      averageCount: 100,
      sampleSize: 1000,
      source: "wiki",
    });
    const bags = await listContainers(db, {
      q: "",
      sort: "profit",
      limit: 50,
      offset: 0,
    });
    const last = bags.rows[bags.rows.length - 1]!;
    expect(last.containerItemId).toBe(999001);
    expect(last.profit).toBeNull();
    expect(last.containerCost).toBeNull();
    expect(last.expectedValue).toBeGreaterThan(0);
    expect(bags.rows[0]!.containerItemId).toBe(999002);
  });

  it("salvage EV nets kit cost per use", async () => {
    const { body } = await toolData("/api/tools/salvage");
    expect(body.data.datasetEmpty).toBe(false);
    // Gross 1.5 x 101 = 151.5; kit 2500/25 = 100/use; item cost 302.5.
    expect(body.data.rows[0]).toMatchObject({
      itemId: 19683,
      kitItemId: 999003,
      expectedValue: 152,
      kitCostPerUse: 100,
      profit: -251,
      unpricedDrops: 0,
    });
  });

  it("bags/salvage resolve duplicate yield sources without double-counting", async () => {
    const db = await freshSeededDb();
    // Same drops/results as the fixture from a second source, plus
    // contents records: one Chance content with no yield (partial
    // flag) and the known drops listed as guaranteed/chance.
    await db.insert(containerDrops).values([
      {
        containerItemId: 999002,
        dropItemId: 19699,
        averageCount: 2,
        sampleSize: 2000,
        source: "curated-2026",
        observedAt: new Date("2026-07-01T00:00:00.000Z"),
      },
      {
        containerItemId: 999002,
        currencyId: "karma",
        averageCount: 5,
        sampleSize: 2000,
        source: "curated-2026",
        observedAt: new Date("2026-07-01T00:00:00.000Z"),
      },
    ]);
    await db.insert(containerContents).values([
      {
        containerItemId: 999002,
        dropItemId: 19699,
        chance: "Chance",
        source: "gw2treasures",
      },
      {
        containerItemId: 999002,
        dropItemId: 19683,
        chance: "Chance",
        source: "gw2treasures",
      },
    ]);
    await db.insert(salvageEntries).values({
      itemId: 19683,
      kitItemId: 999003,
      resultItemId: 19699,
      averageCount: 1.5,
      sampleSize: 2000,
      source: "curated-2026",
      observedAt: new Date("2026-07-01T00:00:00.000Z"),
    });

    const bags = await listContainers(db, {
      q: "",
      sort: "profit",
      limit: 50,
      offset: 0,
    });
    expect(bags.total).toBe(1);
    expect(bags.rows[0]).toMatchObject({
      expectedValue: 212,
      profit: 62,
      sources: ["curated-2026", "wiki"],
      confidence: "high",
      missingYieldContents: 1,
    });
    expect(bags.rows[0]!.drops).toHaveLength(2);
    expect(bags.rows[0]!.drops[0]).toMatchObject({
      source: "curated-2026",
      sources: ["curated-2026", "wiki"],
    });

    const salvage = await listSalvage(db, {
      q: "",
      sort: "profit",
      limit: 50,
      offset: 0,
    });
    expect(salvage.total).toBe(1);
    expect(salvage.rows[0]).toMatchObject({
      expectedValue: 152,
      sources: ["curated", "curated-2026"],
    });
  });

  it("forge deterministic profit per batch", async () => {
    const { body } = await toolData("/api/tools/forge");
    expect(body.data.total).toBe(1);
    // 10 ore x 101 = 1010 cost; output sell value 424.
    expect(body.data.rows[0]).toMatchObject({
      outputItemId: 19683,
      batchCost: 1010,
      batchSellValue: 424,
      profit: -586,
      source: "wiki",
    });
  });

  it("exchange reports currency values, routes, and gem spread", async () => {
    const { body } = await toolData("/api/tools/exchange");
    const karma = body.data.currencies.find(
      (row: { currencyId: string }) => row.currencyId === "karma",
    );
    expect(karma).toMatchObject({
      copperPerUnit: 2,
      via: "Vendor: Test Vendor",
    });
    expect(body.data.unpricedCurrencies).toEqual(["fractal-relic"]);
    expect(body.data.quotes).toHaveLength(2);
    expect(body.data.spreadFraction).toBeCloseTo(10 / 210, 10);
    expect(body.data.vendorRoutes[0]).toMatchObject({
      currencyId: "karma",
      itemId: 19683,
    });
    expect(body.data.exchangeRecipesEmpty).toBe(false);
    expect(body.data.exchangeRecipes[0]).toMatchObject({
      name: "Laurel to ore",
      inputs: [{ label: "Laurel", count: 1 }],
      outputs: [{ label: "Iron Ore", count: 2 }],
    });
  });

  it("craft-everything aggregates disciplines, bands, and totals", async () => {
    const { body } = await toolData("/api/tools/craft-everything");
    expect(body.data.craftAllOnceCost).toBe(303);
    expect(body.data.craftableOutputs).toBe(1);
    expect(body.data.pricedOutputs).toBe(1);
    const weaponsmith = body.data.disciplines.find(
      (row: { discipline: string }) => row.discipline === "Weaponsmith",
    );
    expect(weaponsmith).toMatchObject({
      recipeCount: 1,
      profitableCount: 1,
      bestProfit: 121,
      bestProfitItemName: "Iron Ingot",
    });
    expect(body.data.bands[0]).toMatchObject({
      bandStart: 75,
      bandEnd: 149,
      outputName: "Iron Ingot",
      costToCraft: 303,
    });
  });

  it("craft POST solves a shopping list over the closure", async () => {
    const response = await craft(
      new Request("http://localhost/api/craft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: [{ itemId: 19683, quantity: 2 }] }),
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    // Per ingot: 3 ore x 101 + 10 karma x 2 = 323; x2 = 646.
    expect(body.result.totalCost).toBe(646);
    expect(body.result.shoppingTotal).toBe(606);
    expect(body.result.shoppingList).toEqual([
      expect.objectContaining({ itemId: 19699, quantity: 6, totalCost: 606 }),
    ]);
    expect(body.result.currencySpent).toEqual([
      expect.objectContaining({ currencyId: "karma", amount: 20 }),
    ]);
    expect(body.result.targets[0]).toMatchObject({
      feasible: true,
      method: "craft",
      totalCost: 646,
    });
    expect(body.result.truncated).toBe(false);
  });

  it("craft POST instant-buy pricing and duplicate merging", async () => {
    const response = await craft(
      new Request("http://localhost/api/craft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [
            { itemId: 19683, quantity: 1 },
            { itemId: 19683, quantity: 1 },
          ],
          priceMode: "instant-buy",
        }),
      }),
    );
    const body = await response.json();
    // Ore at sell listing 120: per ingot 3x120 + 20 = 380; x2 = 760.
    expect(body.result.totalCost).toBe(760);
    expect(body.result.targets).toHaveLength(1);
    expect(body.result.targets[0].quantity).toBe(2);
  });

  it("owned-aware solving subtracts owned items and currency", async () => {
    // 2 ingots need 6 ore + 20 karma. Own 4 ore and 15 karma:
    // buy 2 ore x 101 = 202, spend 5 karma valued at 2c = 10.
    const result = await solveCraftList(
      currentDb!,
      [{ itemId: 19683, quantity: 2 }],
      "buy-order",
      {
        ownedItems: new Map([[19699, 4]]),
        ownedCurrencies: new Map([["karma", 15]]),
        disciplines: new Map([["Weaponsmith", 500]]),
        unlockedRecipeIds: new Set(),
      },
    );
    expect(result.accountApplied).toBe(true);
    expect(result.totalCost).toBe(212);
    expect(result.shoppingList).toEqual([
      expect.objectContaining({ itemId: 19699, quantity: 2, totalCost: 202 }),
    ]);
    expect(result.currencySpent).toEqual([
      expect.objectContaining({ currencyId: "karma", amount: 5 }),
    ]);
    expect(result.ownedUsed).toEqual([
      expect.objectContaining({ itemId: 19699, name: "Iron Ore", quantity: 4 }),
    ]);
  });

  it("discipline rating gates crafting when account data is applied", async () => {
    // Recipe needs Weaponsmith/Armorsmith 75; a Chef-only account
    // must buy ingots at 401 instead of crafting at 323.
    const result = await solveCraftList(
      currentDb!,
      [{ itemId: 19683, quantity: 2 }],
      "buy-order",
      {
        ownedItems: new Map(),
        ownedCurrencies: new Map(),
        disciplines: new Map([["Chef", 400]]),
      },
    );
    expect(result.targets[0]).toMatchObject({
      feasible: true,
      method: "buy",
      totalCost: 802,
    });
    expect(result.crafts).toEqual([]);
  });

  it("craft POST with useAccount requires a session", async () => {
    const response = await craft(
      new Request("http://localhost/api/craft", {
        method: "POST",
        headers: { "Content-Type": "application/json", host: "localhost" },
        body: JSON.stringify({
          items: [{ itemId: 19683, quantity: 1 }],
          useAccount: true,
        }),
      }),
    );
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("no_session");
  });

  it("craft POST validates body bounds", async () => {
    for (const payload of [
      {},
      { items: [] },
      { items: [{ itemId: -1, quantity: 1 }] },
      { items: [{ itemId: 19683, quantity: 0 }] },
      { items: [{ itemId: 19683, quantity: 10001 }] },
      {
        items: Array.from({ length: 26 }, (_, i) => ({
          itemId: 1000 + i,
          quantity: 1,
        })),
      },
      { items: [{ itemId: 19683, quantity: 1 }], priceMode: "free" },
    ]) {
      const response = await craft(
        new Request("http://localhost/api/craft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
      expect(response.status, JSON.stringify(payload)).toBe(400);
    }
    const notJson = await craft(
      new Request("http://localhost/api/craft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "not json",
      }),
    );
    expect(notJson.status).toBe(400);
  });

  it("batch summaries preserve order and omit missing ids", async () => {
    const response = await batch(
      request("/api/items/batch?ids=19683,424242,19699"),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items.map((item: { id: number }) => item.id)).toEqual([
      19683, 19699,
    ]);
    const bad = await batch(request("/api/items/batch?ids=abc"));
    expect(bad.status).toBe(400);
  });
});

describe("tool API routes (empty / unconfigured database)", () => {
  it("empty database: tools return graceful empties", async () => {
    currentDb = await freshEmptyDb();
    for (const name of ["recipes", "spread", "delta", "bags", "forge"]) {
      const { response, body } = await toolData(`/api/tools/${name}`);
      expect(response.status, name).toBe(200);
      expect(body.data.total, name).toBe(0);
      expect(body.data.datasetEmpty, name).toBe(true);
      expect(body.freshness.status).toBe("empty");
    }
    const delta = await toolData("/api/tools/delta");
    expect(delta.body.data.history.oldestBucketAt).toBeNull();
    expect(delta.body.data.fallbackReference).toBe(false);
    const salvage = await toolData("/api/tools/salvage");
    expect(salvage.body.data.datasetEmpty).toBe(true);
    const exchange = await toolData("/api/tools/exchange");
    expect(exchange.body.data.currencies).toEqual([]);
    expect(exchange.body.data.exchangeRecipesEmpty).toBe(true);
    const everything = await toolData("/api/tools/craft-everything");
    expect(everything.body.data.disciplines).toEqual([]);
    expect(everything.body.data.craftAllOnceCost).toBeNull();
  });

  it("unconfigured database: tools and craft 503 generic", async () => {
    currentDb = null;
    const { response, body } = await toolData("/api/tools/recipes");
    expect(response.status).toBe(503);
    expect(JSON.stringify(body)).not.toMatch(/DATABASE_URL|postgres:/);
    const craftResponse = await craft(
      new Request("http://localhost/api/craft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: [{ itemId: 19683, quantity: 1 }] }),
      }),
    );
    expect(craftResponse.status).toBe(503);
  });
});
