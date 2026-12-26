import { describe, expect, it } from "vitest";

import {
  summarizeVaultObjectives,
  valueVaultListings,
  type VaultListingInput,
  type VaultPriceInput,
} from "@/lib/wizards-vault-value";

function listing(
  partial: Partial<VaultListingInput> & { id: number },
): VaultListingInput {
  return {
    itemId: partial.id * 10,
    itemCount: 1,
    type: "Normal",
    cost: 100,
    ...partial,
  };
}

describe("valueVaultListings", () => {
  it("values a stack at net proceeds after TP fees, per acclaim", () => {
    // Sell listing 10,000c: list at 9,999c, fees are ceil(5%) = 500c
    // and ceil(10%) = 1,000c, so one unit nets 8,499c. A stack of 2
    // for 100 acclaim nets 16,998c = 169.98c per acclaim.
    const rows = valueVaultListings(
      [listing({ id: 1, itemCount: 2, cost: 100 })],
      new Map([[10, { buyPrice: 9_000, sellPrice: 10_000 }]]),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      unitSellPrice: 10_000,
      netValue: 16_998,
      rank: 1,
      unpricedReason: null,
    });
    expect(rows[0]?.copperPerAcclaim).toBeCloseTo(169.98, 10);
    expect(rows[0]).toMatchObject({ valueSource: "trading-post" });
    expect(rows[0]?.goldPer100Acclaim).toBeCloseTo(1.6998, 10);
  });

  it("ranks by copper per acclaim, not by sticker cost or total value", () => {
    const prices = new Map<number, VaultPriceInput>([
      // Nets 8,499c for 100 acclaim = 84.99c/acclaim.
      [10, { buyPrice: null, sellPrice: 10_000 }],
      // Nets 8,499c for 50 acclaim = 169.98c/acclaim: same item value,
      // half the cost, so it ranks first despite the smaller purchase.
      [20, { buyPrice: null, sellPrice: 10_000 }],
      // Bigger total (5 units) but worse rate: 42,495c / 1,000 = 42.5.
      [30, { buyPrice: null, sellPrice: 10_000 }],
    ]);
    const rows = valueVaultListings(
      [
        listing({ id: 1, cost: 100 }),
        listing({ id: 2, cost: 50 }),
        listing({ id: 3, itemCount: 5, cost: 1_000 }),
      ],
      prices,
    );
    expect(rows.map((row) => [row.id, row.rank])).toEqual([
      [2, 1],
      [1, 2],
      [3, 3],
    ]);
  });

  it("breaks exact rate ties toward the larger total value", () => {
    const prices = new Map<number, VaultPriceInput>([
      [10, { buyPrice: null, sellPrice: 10_000 }],
      [20, { buyPrice: null, sellPrice: 10_000 }],
    ]);
    const rows = valueVaultListings(
      [
        listing({ id: 1, cost: 100 }),
        listing({ id: 2, itemCount: 2, cost: 200 }),
      ],
      prices,
    );
    // Both are 84.99c/acclaim; the 2-unit purchase moves more gold.
    expect(rows.map((row) => row.id)).toEqual([2, 1]);
  });

  it("keeps unpriced listings after priced ones, with no rank", () => {
    const rows = valueVaultListings(
      [
        listing({ id: 1, type: "Legacy", cost: 1_200 }),
        listing({ id: 2, cost: 100 }),
        listing({ id: 3, type: "Featured", cost: 500 }),
        // Price row exists but nothing is listed for sale.
        listing({ id: 4, cost: 35 }),
        // Zero sell price is a cold-start artifact, not a value.
        listing({ id: 5, cost: 10 }),
      ],
      new Map<number, VaultPriceInput>([
        [20, { buyPrice: null, sellPrice: 10_000 }],
        [40, { buyPrice: 500, sellPrice: null }],
        [50, { buyPrice: null, sellPrice: 0 }],
      ]),
    );
    // Priced first, then unpriced by shelf (Featured, Normal by cost,
    // Legacy) — unpriced order carries no value judgment.
    expect(rows.map((row) => row.id)).toEqual([2, 3, 5, 4, 1]);
    expect(rows[0]?.rank).toBe(1);
    for (const row of rows.slice(1)) {
      expect(row.rank).toBeNull();
      expect(row.netValue).toBeNull();
      expect(row.copperPerAcclaim).toBeNull();
      expect(row.unpricedReason).toBe("no-value-source");
      expect(row.valueSource).toBeNull();
      expect(row.goldPer100Acclaim).toBeNull();
    }
  });

  it("treats a non-positive cost or count as invalid, never dividing by it", () => {
    const rows = valueVaultListings(
      [listing({ id: 1, cost: 0 }), listing({ id: 2, itemCount: 0 })],
      new Map<number, VaultPriceInput>([
        [10, { buyPrice: null, sellPrice: 10_000 }],
        [20, { buyPrice: null, sellPrice: 10_000 }],
      ]),
    );
    expect(rows.every((row) => row.rank === null)).toBe(true);
    expect(rows.every((row) => row.unpricedReason === "invalid-listing")).toBe(
      true,
    );
  });

  it("values curated account-bound rewards and ranks them with TP rows", () => {
    const rows = valueVaultListings(
      [
        // Bag of Coins: 1g face for 100 acclaim = 100c/acclaim.
        listing({ id: 1, itemId: 100878, cost: 100 }),
        // Bag of Laurels: 1 laurel at 200c for 50 = 4c/acclaim.
        listing({ id: 2, itemId: 68314, cost: 50 }),
        // Black Lion Key: 125 gems at 40c = 5,000c for 100 = 50/acclaim.
        listing({ id: 3, itemId: 19980, cost: 100 }),
        // TP row netting 8,499c for 100 = 84.99/acclaim.
        listing({ id: 4, itemId: 40, cost: 100 }),
        // Upgrade Extractor: 250/3 gems at 40c for 100 acclaim.
        listing({ id: 5, itemId: 20349, cost: 100 }),
      ],
      new Map([[40, { buyPrice: null, sellPrice: 10_000 }]]),
      { laurelCopperPerUnit: 200, gemCopperPerUnit: 40 },
    );
    expect(rows.map((row) => [row.id, row.rank, row.valueSource])).toEqual([
      [1, 1, "face-value"],
      [4, 2, "trading-post"],
      [3, 3, "gem-store"],
      [5, 4, "gem-store"],
      [2, 5, "currency"],
    ]);
    expect(rows[0]).toMatchObject({
      netValue: 10_000,
      goldPer100Acclaim: 1,
      valueDetail: "1g face value",
    });
    expect(rows[2]).toMatchObject({ netValue: 5_000, valueDetail: "125 gems" });
    expect(rows[3]?.netValue).toBeCloseTo((250 / 3) * 40, 10);
    expect(rows[3]?.valueDetail).toBe("83.3 gems");
    expect(rows[4]).toMatchObject({ netValue: 200, valueDetail: "1 laurel" });
  });

  it("prefers a Trading Post price over the curated value", () => {
    const rows = valueVaultListings(
      [listing({ id: 1, itemId: 19980, cost: 100 })],
      new Map([[19980, { buyPrice: null, sellPrice: 10_000 }]]),
      { gemCopperPerUnit: 40 },
    );
    expect(rows[0]).toMatchObject({
      valueSource: "trading-post",
      netValue: 8_499,
      valueDetail: null,
    });
  });

  it("leaves laurel/gem rows unpriced without currency rates", () => {
    const rows = valueVaultListings(
      [
        listing({ id: 1, itemId: 68314, cost: 50 }),
        listing({ id: 2, itemId: 19980, cost: 100 }),
        // Face value needs no rate.
        listing({ id: 3, itemId: 100878, cost: 100 }),
      ],
      new Map(),
      { laurelCopperPerUnit: null, gemCopperPerUnit: 0 },
    );
    expect(rows.map((row) => row.id)).toEqual([3, 1, 2]);
    expect(rows[0]?.valueSource).toBe("face-value");
    for (const row of rows.slice(1)) {
      expect(row.rank).toBeNull();
      expect(row.unpricedReason).toBe("no-value-source");
    }
  });

  it("handles an empty season", () => {
    expect(valueVaultListings([], new Map())).toEqual([]);
  });
});

describe("summarizeVaultObjectives", () => {
  it("counts objectives and distinct rewards per track", () => {
    const summary = summarizeVaultObjectives([
      { id: 1, title: "Daily A", track: "PvE", acclaim: 10 },
      { id: 2, title: "Daily B", track: "PvE", acclaim: 10 },
      { id: 3, title: "Weekly A", track: "PvE", acclaim: 50 },
      { id: 4, title: "Daily C", track: "WvW", acclaim: 10 },
      { id: 5, title: "Special", track: "PvE", acclaim: 500 },
    ]);
    expect(summary).toEqual([
      { track: "PvE", count: 4, acclaimRewards: [10, 50, 500] },
      { track: "WvW", count: 1, acclaimRewards: [10] },
    ]);
    expect(summarizeVaultObjectives([])).toEqual([]);
  });
});
