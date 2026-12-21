import { priceHistory, type Db } from "@gw2-tools/db";
import { beforeAll, describe, expect, it } from "vitest";

import { freshEmptyDb, freshSeededDb } from "@/test-utils";
import { listVelocity, type VelocityParams } from "@/server/velocity";

const HOUR = 3_600_000;
let db: Db;
let now: Date;

const base: VelocityParams = {
  q: "",
  windowDays: 3,
  sort: "total",
  limit: 50,
  offset: 0,
};

beforeAll(async () => {
  db = await freshSeededDb();
  now = new Date();
  const buckets = [];
  // Iron Ore: 25 hourly snapshots, sell -20/h, buy -10/h.
  for (let i = 24; i >= 0; i--) {
    buckets.push({
      itemId: 19699,
      resolution: "hourly",
      bucketStart: new Date(now.getTime() - i * HOUR),
      buyPrice: 100,
      sellPrice: 120,
      buyQuantity: 5000 - (24 - i) * 10,
      sellQuantity: 3000 - (24 - i) * 20,
    });
  }
  // Iron Ingot: flat quantities (the seed adds one hourly bucket too).
  for (let i = 24; i >= 0; i--) {
    buckets.push({
      itemId: 19683,
      resolution: "hourly",
      bucketStart: new Date(now.getTime() - i * HOUR),
      buyPrice: 400,
      sellPrice: 500,
      buyQuantity: 900,
      sellQuantity: 700,
    });
  }
  // Test Bag of Gear: only 4 buckets over 3 hours — too thin to rate.
  for (let i = 3; i >= 0; i--) {
    buckets.push({
      itemId: 999002,
      resolution: "hourly",
      bucketStart: new Date(now.getTime() - i * HOUR),
      buyPrice: 140,
      sellPrice: 160,
      buyQuantity: 100 - (3 - i) * 5,
      sellQuantity: 100 - (3 - i) * 5,
    });
  }
  await db.insert(priceHistory).values(buckets);
});

describe("listVelocity (pglite fixture)", () => {
  it("estimates sold/bought per day from quantity declines, fastest first", async () => {
    const page = await listVelocity(db, { ...base, now });
    expect(page.rows[0]).toMatchObject({
      itemId: 19699,
      name: "Iron Ore",
      soldPerDay: 480, // 20/hour
      boughtPerDay: 240, // 10/hour
      totalPerDay: 720,
      confidence: "medium",
      sampleCount: 25,
      supply: 3000,
      demand: 5000,
      buyPrice: 100,
      sellPrice: 120,
      spread: 20,
      daysOfSupply: 6.25,
    });
    expect(page.rows[0]!.spreadFraction).toBeCloseTo(0.2, 10);
    expect(page.historyEarliestAt).not.toBeNull();
    expect(page.historyLatestAt).not.toBeNull();
  });

  it("flat quantities estimate a real zero, not a missing row", async () => {
    // Trigram search also matches Iron Ore; pick the ingot row out.
    const page = await listVelocity(db, { ...base, q: "iron ingot", now });
    const ingot = page.rows.find((row) => row.itemId === 19683);
    expect(ingot).toBeDefined();
    // The seed's extra hourly bucket (690 sell / 880 buy an hour ago)
    // adds a small decline on top of the flat series, so allow slack.
    expect(ingot!.totalPerDay).toBeLessThan(50);
    expect(ingot!.spread).toBe(100);
  });

  it("thin history is dropped and counted, not rated", async () => {
    const page = await listVelocity(db, { ...base, now });
    expect(page.rows.some((row) => row.itemId === 999002)).toBe(false);
    expect(page.thinCandidates).toBeGreaterThanOrEqual(1);
  });

  it("filters by minimum rate and confidence", async () => {
    const fast = await listVelocity(db, {
      ...base,
      minTotalPerDay: 100,
      now,
    });
    expect(fast.rows.map((row) => row.itemId)).toEqual([19699]);

    const highOnly = await listVelocity(db, {
      ...base,
      minConfidence: "high",
      now,
    });
    expect(highOnly.total).toBe(0); // 24h of history is only medium
  });

  it("sorts by spread and name within the candidate pool", async () => {
    const bySpread = await listVelocity(db, { ...base, sort: "spread", now });
    expect(bySpread.rows[0]!.itemId).toBe(19683); // spread 100 > 20
    const byName = await listVelocity(db, { ...base, sort: "name", now });
    expect(byName.rows.map((row) => row.name)).toEqual([
      "Iron Ingot",
      "Iron Ore",
    ]);
  });

  it("search with no match is an empty page, history span still reported", async () => {
    const page = await listVelocity(db, {
      ...base,
      q: "no such item xyz",
      now,
    });
    expect(page.total).toBe(0);
    expect(page.rows).toEqual([]);
    expect(page.historyLatestAt).not.toBeNull();
  });

  it("null db and empty history degrade to an empty page", async () => {
    const noDb = await listVelocity(null, { ...base, now });
    expect(noDb).toMatchObject({
      rows: [],
      total: 0,
      historyEarliestAt: null,
      historyLatestAt: null,
    });

    const emptyDb = await freshEmptyDb();
    const empty = await listVelocity(emptyDb, { ...base, now });
    expect(empty.total).toBe(0);
    expect(empty.historyEarliestAt).toBeNull();
    expect(empty.candidatesConsidered).toBe(0);
  });
});
