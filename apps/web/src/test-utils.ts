import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as schema from "@gw2-tools/db";
import type { Db } from "@gw2-tools/db";
import { drizzle } from "drizzle-orm/pglite";

/**
 * Fresh pglite DB with the real packages/db migrations applied, seeded
 * with a small catalog: iron ore -> iron ingot crafting, prices,
 * history, computed cost with breakdown, rankings, vendor/forge rows.
 * No network, no live database.
 */
export async function freshSeededDb(): Promise<Db> {
  const client = new PGlite({ extensions: { pg_trgm } });
  const dir = fileURLToPath(
    new URL("../../../packages/db/migrations/", import.meta.url),
  );
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sqlText = readFileSync(join(dir, file), "utf8");
    for (const stmt of sqlText.split("--> statement-breakpoint")) {
      if (stmt.trim()) await client.exec(stmt);
    }
  }
  // PgliteDatabase and NodePgDatabase share the query-builder surface
  // the web tier uses; the cast bridges their session types for tests.
  const db = drizzle(client, { schema }) as unknown as Db;
  await seed(db);
  return db;
}

export async function freshEmptyDb(): Promise<Db> {
  const client = new PGlite({ extensions: { pg_trgm } });
  const dir = fileURLToPath(
    new URL("../../../packages/db/migrations/", import.meta.url),
  );
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sqlText = readFileSync(join(dir, file), "utf8");
    for (const stmt of sqlText.split("--> statement-breakpoint")) {
      if (stmt.trim()) await client.exec(stmt);
    }
  }
  return drizzle(client, { schema }) as unknown as Db;
}

async function seed(db: Db): Promise<void> {
  await db.insert(schema.currencies).values([
    { id: "coin", name: "Coin" },
    { id: "karma", name: "Karma" },
    { id: "laurel", name: "Laurel" },
    { id: "gem", name: "Gem" },
  ]);
  await db.insert(schema.items).values([
    {
      id: 19699,
      name: "Iron Ore",
      type: "CraftingMaterial",
      rarity: "Fine",
      vendorValue: 3,
      icon: "https://render.guildwars2.com/file/iron-ore.png",
      tradable: true,
    },
    {
      id: 19683,
      name: "Iron Ingot",
      type: "CraftingMaterial",
      rarity: "Fine",
      vendorValue: 8,
      icon: "https://render.guildwars2.com/file/iron-ingot.png",
      tradable: true,
    },
    {
      id: 19750,
      name: "Copper Ore",
      type: "CraftingMaterial",
      rarity: "Basic",
      vendorValue: 3,
      tradable: true,
    },
    {
      id: 999002,
      name: "Test Bag of Gear",
      type: "Container",
      rarity: "Rare",
      vendorValue: 10,
      tradable: true,
    },
    {
      id: 999003,
      name: "Test Salvage Kit",
      type: "SalvageKit",
      rarity: "Rare",
      vendorValue: 100,
      tradable: true,
      details: { charges: 25 },
    },
    {
      id: 999001,
      name: "<script>alert(1)</script> Relic",
      type: "Gizmo",
      rarity: "Exotic",
      tradable: false,
    },
  ]);
  await db.insert(schema.recipes).values({
    id: 2001,
    type: "Refinement",
    outputItemId: 19683,
    outputCount: 1,
    minRating: 75,
    disciplines: ["Weaponsmith", "Armorsmith"],
  });
  await db.insert(schema.recipeIngredients).values([
    { recipeId: 2001, position: 0, itemId: 19699, count: 3 },
    { recipeId: 2001, position: 1, currencyId: "karma", count: 10 },
  ]);
  const now = new Date();
  await db.insert(schema.pricesCurrent).values([
    {
      itemId: 19699,
      buyPrice: 100,
      buyQuantity: 5000,
      sellPrice: 120,
      sellQuantity: 3000,
      updatedAt: now,
    },
    {
      itemId: 999002,
      buyPrice: 140,
      buyQuantity: 100,
      sellPrice: 160,
      sellQuantity: 100,
      updatedAt: now,
    },
    {
      itemId: 999003,
      buyPrice: 2400,
      buyQuantity: 50,
      sellPrice: 2600,
      sellQuantity: 50,
      updatedAt: now,
    },
    {
      itemId: 19683,
      buyPrice: 400,
      buyQuantity: 900,
      sellPrice: 500,
      sellQuantity: 700,
      updatedAt: now,
    },
  ]);
  const day = 24 * 60 * 60 * 1000;
  await db.insert(schema.priceHistory).values([
    {
      itemId: 19683,
      resolution: "daily",
      bucketStart: new Date(now.getTime() - 8 * day),
      buyPrice: 300,
      sellPrice: 400,
      buyQuantity: 700,
      sellQuantity: 500,
    },
    {
      itemId: 19683,
      resolution: "daily",
      bucketStart: new Date(now.getTime() - 6 * day),
      buyPrice: 350,
      sellPrice: 450,
      buyQuantity: 800,
      sellQuantity: 600,
    },
    {
      itemId: 19683,
      resolution: "daily",
      bucketStart: new Date(now.getTime() - 1 * day),
      buyPrice: 390,
      sellPrice: 490,
      buyQuantity: 850,
      sellQuantity: 650,
    },
    {
      itemId: 19683,
      resolution: "hourly",
      bucketStart: new Date(now.getTime() - 60 * 60 * 1000),
      buyPrice: 398,
      sellPrice: 498,
      buyQuantity: 880,
      sellQuantity: 690,
    },
  ]);
  await db.insert(schema.computedCosts).values({
    itemId: 19683,
    recipeId: 2001,
    method: "craft",
    costToCraft: 303,
    directBuy: 401,
    sellValue: 424,
    profit: 121,
    computedAt: now,
    breakdown: {
      version: 1,
      method: "craft",
      feasible: true,
      unitCost: { numerator: "605", denominator: "2" },
      craftCost: { numerator: "605", denominator: "2" },
      directBuy: { numerator: "401", denominator: "1" },
      sellValue: { numerator: "424", denominator: "1" },
      profit: { numerator: "243", denominator: "2" },
      acquisitionProfit: { numerator: "243", denominator: "2" },
      recipeId: 2001,
      currencyCosts: [
        { currencyId: "karma", amount: { numerator: "10", denominator: "1" } },
      ],
      ingredients: [
        {
          itemId: 19699,
          quantity: { numerator: "3", denominator: "1" },
          method: "buy",
          totalCost: { numerator: "303", denominator: "1" },
          currencyCosts: [],
        },
      ],
      alternatives: [
        {
          method: "buy",
          unitCost: { numerator: "401", denominator: "1" },
        },
        {
          method: "craft",
          recipeId: 2001,
          unitCost: { numerator: "605", denominator: "2" },
        },
      ],
      provisional: false,
      provisionalReasons: [],
      snapshotAt: now.toISOString(),
      priceAsOf: now.toISOString(),
    },
  });
  await db.insert(schema.frontPageRankings).values([
    {
      category: "craft-profit",
      rank: 1,
      itemId: 19683,
      metric: 121,
      computedAt: now,
    },
    {
      category: "craft-roi",
      rank: 1,
      itemId: 19683,
      metric: 0.4,
      computedAt: now,
    },
    {
      category: "delta-up",
      rank: 1,
      itemId: 19699,
      // Fraction units, as the worker materializes them (0.125 = +12.5%).
      metric: 0.125,
      computedAt: now,
    },
  ]);
  await db.insert(schema.vendorOffers).values({
    itemId: 19683,
    vendorName: "Test Vendor",
    currencyId: "karma",
    costAmount: 500,
    quantity: 1,
    source: "wiki",
  });
  const forge = await db
    .insert(schema.forgeRecipes)
    .values({ outputItemId: 19683, outputCount: 1, source: "wiki" })
    .returning({ id: schema.forgeRecipes.id });
  await db.insert(schema.forgeIngredients).values({
    forgeRecipeId: forge[0]!.id,
    position: 0,
    itemId: 19699,
    count: 10,
  });
  const breakdownFor = (unitCost: number) => ({
    version: 1,
    method: "buy",
    feasible: true,
    unitCost: { numerator: String(unitCost), denominator: "1" },
    craftCost: null,
    directBuy: { numerator: String(unitCost), denominator: "1" },
    sellValue: null,
    profit: null,
    acquisitionProfit: null,
    currencyCosts: [],
    ingredients: [],
    alternatives: [],
    provisional: false,
    provisionalReasons: [],
    snapshotAt: now.toISOString(),
    priceAsOf: now.toISOString(),
  });
  await db.insert(schema.computedCosts).values([
    {
      itemId: 19699,
      method: "buy",
      directBuy: 101,
      sellValue: 101,
      computedAt: now,
      breakdown: breakdownFor(101),
    },
    {
      itemId: 999002,
      method: "buy",
      directBuy: 150,
      sellValue: 135,
      computedAt: now,
      breakdown: breakdownFor(150),
    },
    {
      itemId: 999003,
      method: "buy",
      directBuy: 2500,
      sellValue: 2210,
      computedAt: now,
      breakdown: breakdownFor(2500),
    },
  ]);
  await db.insert(schema.containerDrops).values([
    {
      containerItemId: 999002,
      dropItemId: 19699,
      averageCount: 2,
      sampleSize: 100,
      source: "wiki",
    },
    {
      containerItemId: 999002,
      currencyId: "karma",
      averageCount: 5,
      sampleSize: 100,
      source: "wiki",
    },
  ]);
  await db.insert(schema.salvageEntries).values({
    itemId: 19683,
    kitItemId: 999003,
    resultItemId: 19699,
    averageCount: 1.5,
    sampleSize: 50,
    source: "curated",
  });
  await db.insert(schema.exchangeRates).values([
    {
      pair: "gems_to_gold",
      quantity: 400,
      coinsPerGem: 200,
      recordedAt: now,
    },
    {
      pair: "gold_to_gems",
      quantity: 100000,
      coinsPerGem: 210,
      recordedAt: now,
    },
  ]);
  await db.insert(schema.exchangeRecipes).values({
    name: "Laurel to ore",
    inputs: [{ kind: "currency", currencyId: "laurel", count: 1 }],
    outputs: [{ kind: "item", itemId: 19699, count: 2 }],
    source: "curated",
  });
  await db.insert(schema.appState).values({
    key: "compute:metadata",
    value: {
      version: 1,
      computedAt: now.toISOString(),
      snapshotAt: now.toISOString(),
      priceAsOf: now.toISOString(),
      oldestPriceAt: now.toISOString(),
      provisional: false,
      provisionalReasons: [],
      currencyValues: {
        coin: { copperPerUnit: "1", via: "definition" },
        karma: { copperPerUnit: "2", via: "vendor_offer:1 (Test Vendor)" },
        laurel: {
          copperPerUnit: "50",
          via: "exchange_recipe:1 (Laurel to ore)",
        },
        gem: { copperPerUnit: "200", via: "exchange:gems_to_gold" },
      },
      unpricedCurrencies: ["fractal-relic"],
      exchangeQuotes: {
        gems_to_gold: {
          coinsPerGem: 200,
          quantity: 400,
          recordedAt: now.toISOString(),
        },
        gold_to_gems: {
          coinsPerGem: 210,
          quantity: 100000,
          recordedAt: now.toISOString(),
        },
      },
    },
  });
}
