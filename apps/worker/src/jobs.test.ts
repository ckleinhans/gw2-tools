import {
  appState,
  currencies,
  exchangeRates,
  items,
  jobRuns,
  priceHistory,
  pricesCurrent,
  recipeIngredients,
  recipes,
} from "@gw2-tools/db";
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  currencySlug,
  slugifyCurrencyName,
  syncCurrencies,
} from "./jobs/currencies.js";
import { syncExchange } from "./jobs/exchange.js";
import { syncItems } from "./jobs/items.js";
import { makeSyncPrices, syncPrices } from "./jobs/prices.js";
import { syncRecipes } from "./jobs/recipes.js";
import { downsampleHistory } from "./jobs/downsample.js";
import {
  bulk,
  fakeApi,
  fakeContext,
  fakeCurrency,
  fakeItem,
  fakePrice,
  fakeRecipe,
  freshDb,
  seedCurrencies,
} from "./test-utils.js";

describe("sync-items", () => {
  it("is incremental by default, idempotent, and preserves tradable", async () => {
    const db = await freshDb();
    const catalog = [fakeItem(1, "Iron Ore"), fakeItem(2, "Iron Ingot")];
    let fetchedIds: number[] = [];
    const api = fakeApi({
      itemIds: async () => [1, 2],
      items: async (ids) => {
        fetchedIds = [...ids];
        return bulk(catalog)(ids);
      },
    });
    const ctx = fakeContext(db, { api });

    const first = await syncItems(ctx, {});
    expect(first.rowsProcessed).toBe(2);
    expect(fetchedIds).toEqual([1, 2]);

    // Second incremental run fetches nothing new.
    fetchedIds = [];
    const second = await syncItems(ctx, {});
    expect(second.rowsProcessed).toBe(0);
    expect(fetchedIds).toEqual([]);

    // Prices mark item 1 tradable; a full re-sync must not clobber it,
    // and must refresh changed fields.
    await db.update(items).set({ tradable: true }).where(eq(items.id, 1));
    catalog[0] = fakeItem(1, "Iron Ore (renamed)");
    const full = await syncItems(ctx, { full: true });
    expect(full.rowsProcessed).toBe(2);
    const rows = await db.select().from(items).orderBy(asc(items.id));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.name).toBe("Iron Ore (renamed)");
    expect(rows[0]?.tradable).toBe(true);
    expect(rows[1]?.tradable).toBe(false);
  });

  it("upserts many batches idempotently and logs progress", async () => {
    const db = await freshDb();
    const ids = Array.from({ length: 12_000 }, (_, i) => i + 1);
    const catalog = new Map(ids.map((id) => [id, fakeItem(id)]));
    const api = fakeApi({
      itemIds: async () => ids,
      items: async (batch) => ({
        items: batch.flatMap((id) => {
          const item = catalog.get(id);
          return item ? [item] : [];
        }),
        missingIds: batch.filter((id) => !catalog.has(id)),
      }),
    });
    const logs: {
      message: string;
      fields?: Record<string, unknown> | undefined;
    }[] = [];
    const ctx = fakeContext(db, {
      api,
      log: (message, fields) => logs.push({ message, fields }),
    });

    const first = await syncItems(ctx, { full: true });
    expect(first.rowsProcessed).toBe(12_000);
    expect(await db.select({ id: items.id }).from(items)).toHaveLength(12_000);

    // Progress: start, one log crossing 5,000 rows, one at completion.
    const progressLogs = logs.filter(
      (entry) => entry.message === "job sync-items progress",
    );
    expect(progressLogs.map((entry) => entry.fields?.rowsProcessed)).toEqual([
      0, 8_000, 12_000,
    ]);
    expect(progressLogs[0]?.fields).toMatchObject({ phase: "start" });
    expect(progressLogs[2]?.fields).toMatchObject({
      totalRows: 12_000,
      percent: 100,
    });

    // Full re-run upserts in place: same row count, refreshed fields.
    catalog.set(1, fakeItem(1, "Renamed"));
    const second = await syncItems(ctx, { full: true });
    expect(second.rowsProcessed).toBe(12_000);
    expect(await db.select({ id: items.id }).from(items)).toHaveLength(12_000);
    const renamed = await db.select().from(items).where(eq(items.id, 1));
    expect(renamed[0]?.name).toBe("Renamed");
  });
});

describe("sync-recipes", () => {
  it("replaces ingredients, resolves currency, skips missing items", async () => {
    const db = await freshDb();
    await seedCurrencies(db);
    await db.insert(items).values([
      { id: 1, name: "Iron Ore", type: "CraftingMaterial" },
      { id: 2, name: "Iron Ingot", type: "CraftingMaterial" },
    ]);
    let catalog = [
      fakeRecipe(10, 2, [
        { type: "Item", id: 1, count: 3 },
        { type: "Currency", id: 2, count: 10 }, // Karma
      ]),
      fakeRecipe(11, 999, [{ type: "Item", id: 1, count: 1 }]), // missing output
      fakeRecipe(12, 2, [{ type: "Item", id: 888, count: 1 }]), // missing ingredient
      fakeRecipe(13, 2, [{ type: "GuildUpgrade", id: 5, count: 1 }]),
      fakeRecipe(14, 2, [{ type: "Currency", id: 999, count: 1 }]),
    ];
    const api = fakeApi({
      recipeIds: async () => catalog.map((recipe) => recipe.id),
      recipes: (ids) => bulk(catalog)(ids),
    });
    const ctx = fakeContext(db, { api });

    const result = await syncRecipes(ctx, {});
    expect(result.rowsProcessed).toBe(1);
    expect(result.details.skippedCount).toBe(4);
    let ingredients = await db
      .select()
      .from(recipeIngredients)
      .orderBy(asc(recipeIngredients.position));
    expect(ingredients).toHaveLength(2);
    expect(ingredients[0]).toMatchObject({ itemId: 1, count: 3 });
    expect(ingredients[1]).toMatchObject({ currencyId: "karma", count: 10 });

    // Re-run with a changed ingredient list: old rows are replaced,
    // not accumulated.
    catalog = [fakeRecipe(10, 2, [{ type: "Item", id: 1, count: 5 }])];
    await syncRecipes(ctx, {});
    ingredients = await db.select().from(recipeIngredients);
    expect(ingredients).toHaveLength(1);
    expect(ingredients[0]?.count).toBe(5);
    expect(await db.select().from(recipes)).toHaveLength(1);
  });

  it("replaces ingredients across many batches idempotently", async () => {
    const db = await freshDb();
    await seedCurrencies(db);
    await db.insert(items).values([
      { id: 1, name: "Iron Ore", type: "CraftingMaterial" },
      { id: 2, name: "Iron Ingot", type: "CraftingMaterial" },
    ]);
    const recipeIds = Array.from({ length: 2_500 }, (_, i) => i + 10);
    let ingredientCount = 3;
    const api = fakeApi({
      recipeIds: async () => recipeIds,
      recipes: async (batch) => ({
        items: batch.map((id) =>
          fakeRecipe(id, 2, [
            { type: "Item", id: 1, count: ingredientCount },
            { type: "Currency", id: 2, count: 10 },
          ]),
        ),
        missingIds: [],
      }),
    });
    const logs: string[] = [];
    const ctx = fakeContext(db, {
      api,
      log: (message) => logs.push(message),
    });

    const first = await syncRecipes(ctx, {});
    expect(first.rowsProcessed).toBe(2_500);
    expect(await db.select().from(recipes)).toHaveLength(2_500);
    expect(await db.select().from(recipeIngredients)).toHaveLength(5_000);
    expect(logs).toContain("job sync-recipes progress");

    ingredientCount = 7;
    const second = await syncRecipes(ctx, {});
    expect(second.rowsProcessed).toBe(2_500);
    expect(await db.select().from(recipes)).toHaveLength(2_500);
    const ingredients = await db.select().from(recipeIngredients);
    expect(ingredients).toHaveLength(5_000);
    expect(
      ingredients
        .filter((row) => row.itemId === 1)
        .every((row) => row.count === 7),
    ).toBe(true);
  });
});

describe("sync-prices", () => {
  it("sweeps 1/10 per run, wraps the cursor, nulls zero-quantity sides", async () => {
    const db = await freshDb();
    const ids = Array.from({ length: 20 }, (_, i) => i + 1);
    await db
      .insert(items)
      .values(ids.map((id) => ({ id, name: `Item ${id}`, type: "T" })));
    const catalog = ids.map((id) =>
      id === 1
        ? fakePrice(
            id,
            { quantity: 0, unit_price: 0 },
            { quantity: 5, unit_price: 120 },
          )
        : fakePrice(
            id,
            { quantity: 10, unit_price: 100 },
            { quantity: 5, unit_price: 120 },
          ),
    );
    const api = fakeApi({
      priceIds: async () => ids,
      prices: bulk(catalog),
    });
    const ctx = fakeContext(db, { api });

    const first = await syncPrices(ctx, {});
    expect(first.rowsProcessed).toBe(2); // ceil(20/10)
    expect(first.details).toMatchObject({ cursor: 0, nextCursor: 2 });

    const current = await db
      .select()
      .from(pricesCurrent)
      .orderBy(asc(pricesCurrent.itemId));
    expect(current.map((row) => row.itemId)).toEqual([1, 2]);
    expect(current[0]?.buyPrice).toBeNull();
    expect(current[0]?.buyQuantity).toBeNull();
    expect(current[0]?.sellPrice).toBe(120);

    const history = await db.select().from(priceHistory);
    expect(history).toHaveLength(2);
    expect(history[0]?.resolution).toBe("hourly");
    expect(history[0]?.bucketStart.toISOString()).toBe(
      "2026-12-20T12:00:00.000Z",
    );
    const itemRows = await db.select().from(items).orderBy(asc(items.id));
    expect(itemRows[0]?.tradable).toBe(true);
    expect(itemRows[2]?.tradable).toBe(false);

    // Nine more runs finish the cycle and wrap the cursor to 0.
    let last = first;
    for (let i = 0; i < 9; i++) last = await syncPrices(ctx, {});
    expect(last.details).toMatchObject({ nextCursor: 0, cycleComplete: true });
    expect(await db.select().from(pricesCurrent)).toHaveLength(20);
    const cursor = await db
      .select()
      .from(appState)
      .where(eq(appState.key, "prices_cursor"));
    expect(cursor[0]?.value).toBe(0);

    // Re-running within the same hour upserts the same history bucket.
    await syncPrices(ctx, {});
    expect(await db.select().from(priceHistory)).toHaveLength(20);
  });

  it("skips prices for items not in the mirror", async () => {
    const db = await freshDb();
    const api = fakeApi({
      priceIds: async () => [42],
      prices: bulk([
        fakePrice(
          42,
          { quantity: 1, unit_price: 5 },
          { quantity: 1, unit_price: 6 },
        ),
      ]),
    });
    const logs: {
      message: string;
      fields?: Record<string, unknown> | undefined;
    }[] = [];
    const result = await syncPrices(
      fakeContext(db, {
        api,
        log: (message, fields) => logs.push({ message, fields }),
      }),
      {},
    );
    expect(result.rowsProcessed).toBe(0);
    expect(result.details.unknownItemCount).toBe(1);
    expect(logs.map((entry) => entry.fields?.phase)).toEqual([
      "start",
      "fetched",
      "write-start",
      undefined,
    ]);
    expect(logs.at(-1)).toEqual({
      message: "job sync-prices progress",
      fields: expect.objectContaining({
        job: "sync-prices",
        rowsProcessed: 1,
        totalRows: 1,
        percent: 100,
      }),
    });
  });
});

describe("sync-exchange", () => {
  it("records both directions at the fixed quote sizes", async () => {
    const db = await freshDb();
    const result = await syncExchange(fakeContext(db), {});
    expect(result.rowsProcessed).toBe(2);
    const rows = await db
      .select()
      .from(exchangeRates)
      .orderBy(asc(exchangeRates.id));
    expect(rows[0]).toMatchObject({
      pair: "gems_to_gold",
      quantity: 800,
      coinsPerGem: 200,
    });
    expect(rows[1]).toMatchObject({
      pair: "gold_to_gems",
      quantity: 1_000_000,
      coinsPerGem: 300,
    });
  });
});

describe("downsample-history", () => {
  it("moves hourly->daily->weekly, prunes job_runs, is idempotent", async () => {
    const db = await freshDb();
    await db.insert(items).values({ id: 1, name: "Iron Ore", type: "T" });
    const now = new Date("2026-12-20T12:00:00.000Z");
    await db.insert(priceHistory).values([
      // Two hourly buckets on 2026-12-10 (>7d old): last price wins,
      // max quantities win.
      {
        itemId: 1,
        resolution: "hourly",
        bucketStart: new Date("2026-12-10T01:00:00Z"),
        buyPrice: 90,
        sellPrice: 110,
        buyQuantity: 50,
        sellQuantity: 5,
      },
      {
        itemId: 1,
        resolution: "hourly",
        bucketStart: new Date("2026-12-10T23:00:00Z"),
        buyPrice: 100,
        sellPrice: 120,
        buyQuantity: 10,
        sellQuantity: 7,
      },
      // Recent hourly stays.
      {
        itemId: 1,
        resolution: "hourly",
        bucketStart: new Date("2026-12-20T11:00:00Z"),
        buyPrice: 101,
        sellPrice: 121,
        buyQuantity: 3,
        sellQuantity: 3,
      },
      // Daily buckets >1y old in the same week (Mon 2025-12-01).
      {
        itemId: 1,
        resolution: "daily",
        bucketStart: new Date("2025-12-01T00:00:00Z"),
        buyPrice: 80,
        sellPrice: 90,
        buyQuantity: 20,
        sellQuantity: 2,
      },
      {
        itemId: 1,
        resolution: "daily",
        bucketStart: new Date("2025-12-03T00:00:00Z"),
        buyPrice: 85,
        sellPrice: 95,
        buyQuantity: 9,
        sellQuantity: 4,
      },
    ]);
    await db.insert(jobRuns).values([
      {
        jobName: "sync-prices",
        status: "success",
        startedAt: new Date("2026-01-01T00:00:00Z"), // >90d old
      },
      {
        jobName: "sync-prices",
        status: "success",
        startedAt: new Date("2026-12-19T00:00:00Z"),
      },
    ]);

    const ctx = fakeContext(db, { now: () => now });
    const result = await downsampleHistory(ctx, {});
    expect(result.details).toMatchObject({
      hourlyMoved: 2,
      dailyMoved: 2,
      prunedJobRuns: 1,
    });

    const rows = await db
      .select()
      .from(priceHistory)
      .orderBy(asc(priceHistory.bucketStart));
    expect(rows.map((row) => row.resolution)).toEqual([
      "weekly",
      "daily",
      "hourly",
    ]);
    expect(rows[0]).toMatchObject({
      buyPrice: 85,
      sellPrice: 95,
      buyQuantity: 20,
      sellQuantity: 4,
    });
    expect(rows[0]?.bucketStart.toISOString()).toBe("2025-12-01T00:00:00.000Z");
    expect(rows[1]).toMatchObject({
      buyPrice: 100,
      sellPrice: 120,
      buyQuantity: 50,
      sellQuantity: 7,
    });
    expect(await db.select().from(jobRuns)).toHaveLength(1);

    const again = await downsampleHistory(ctx, {});
    expect(again.rowsProcessed).toBe(0);
    expect(await db.select().from(priceHistory)).toHaveLength(3);
  });
});

describe("sync-prices compute trigger", () => {
  it("triggers compute-all only when a full cycle completes", async () => {
    const db = await freshDb();
    const ids = Array.from({ length: 20 }, (_, i) => i + 1);
    await db
      .insert(items)
      .values(ids.map((id) => ({ id, name: `Item ${id}`, type: "T" })));
    const api = fakeApi({
      priceIds: async () => ids,
      prices: bulk(
        ids.map((id) =>
          fakePrice(
            id,
            { quantity: 10, unit_price: 100 },
            { quantity: 5, unit_price: 120 },
          ),
        ),
      ),
    });
    const triggered: string[] = [];
    const job = makeSyncPrices(async (name) => {
      triggered.push(name);
      return { status: "success" };
    });
    const ctx = fakeContext(db, { api });

    // First chunk of 10: cycle not complete, no trigger.
    const first = await job(ctx, { triggerComputeOnCycle: true });
    expect(first.details).toMatchObject({
      cycleComplete: false,
      triggeredCompute: null,
    });
    expect(triggered).toEqual([]);

    let last = first;
    for (let i = 0; i < 9; i++) {
      last = await job(ctx, { triggerComputeOnCycle: true });
    }
    expect(last.details).toMatchObject({
      cycleComplete: true,
      triggeredCompute: "success",
    });
    expect(triggered).toEqual(["compute-all"]);
  });

  it("compute failure does not fail the price sync", async () => {
    const db = await freshDb();
    await db.insert(items).values({ id: 1, name: "Ore", type: "T" });
    const api = fakeApi({
      priceIds: async () => [1],
      prices: bulk([
        fakePrice(
          1,
          { quantity: 10, unit_price: 100 },
          { quantity: 5, unit_price: 120 },
        ),
      ]),
    });
    const job = makeSyncPrices(async () => ({ status: "error" }));
    const result = await job(fakeContext(db, { api }), {
      triggerComputeOnCycle: true,
    });
    expect(result.rowsProcessed).toBe(1);
    expect(result.details).toMatchObject({ triggeredCompute: "error" });
    expect(await db.select().from(pricesCurrent)).toHaveLength(1);
  });
});

describe("sync-currencies", () => {
  it("slugifies names but preserves seeded slugs", () => {
    expect(slugifyCurrencyName("Lump of Aurillium")).toBe("lump-of-aurillium");
    expect(slugifyCurrencyName("PvP League Ticket")).toBe("pvp-league-ticket");
    expect(currencySlug("WvW Skirmish Claim Ticket")).toBe(
      "wvw-skirmish-ticket",
    );
    expect(currencySlug("Coin")).toBe("coin");
    expect(currencySlug("Fractal Relic")).toBe("fractal-relic");
  });

  it("mirrors /v2/currencies, skipping empty and duplicate names", async () => {
    const db = await freshDb();
    await seedCurrencies(db);
    const catalog = [
      fakeCurrency(1, "Coin", "https://example.com/coin.png"),
      fakeCurrency(7, "Fractal Relic"),
      fakeCurrency(26, "WvW Skirmish Claim Ticket"),
      fakeCurrency(39, "Gaeting Crystal", "https://example.com/gaeting.png"),
      fakeCurrency(74, ""),
      fakeCurrency(77, "Gaeting Crystal"),
      fakeCurrency(80, "Lump of Aurillium"),
    ];
    const api = fakeApi({
      currencyIds: async () => catalog.map((entry) => entry.id),
      currencies: bulk(catalog),
    });
    const ctx = fakeContext(db, { api });

    const result = await syncCurrencies(ctx, {});
    expect(result.rowsProcessed).toBe(5);
    expect(result.details).toMatchObject({
      apiIds: 7,
      skippedEmptyIds: [74],
      skippedDuplicates: [{ id: 77, slug: "gaeting-crystal" }],
    });

    const rows = await db.select().from(currencies).orderBy(asc(currencies.id));
    const byId = new Map(rows.map((row) => [row.id, row]));
    // Seeded rows survive under their existing slugs, icon refreshed.
    expect(byId.get("coin")).toMatchObject({
      name: "Coin",
      icon: "https://example.com/coin.png",
    });
    expect(byId.get("wvw-skirmish-ticket")?.name).toBe(
      "WvW Skirmish Claim Ticket",
    );
    expect(byId.has("wvw-skirmish-claim-ticket")).toBe(false);
    // Duplicate Gaeting Crystal collapses to one row (lowest id wins).
    expect(rows.filter((row) => row.id === "gaeting-crystal")).toHaveLength(1);
    expect(byId.get("gaeting-crystal")?.icon).toBe(
      "https://example.com/gaeting.png",
    );
    expect(byId.get("lump-of-aurillium")?.name).toBe("Lump of Aurillium");
    expect(rows.some((row) => row.name === "")).toBe(false);

    // Idempotent: a second run upserts the same set.
    const again = await syncCurrencies(ctx, {});
    expect(again.rowsProcessed).toBe(5);
    expect(await db.select().from(currencies)).toHaveLength(rows.length);
  });
});
