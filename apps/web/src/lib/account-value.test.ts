import { rational, rationalFromInt } from "@gw2-tools/core";
import { describe, expect, it } from "vitest";

import { valueAccount, type ItemPriceInfo } from "@/lib/account-value";

/**
 * Valuation math: list vs instant totals net of TP fees, bound and
 * unpriced stacks counted instead of valued, wallet currencies only
 * where a copper rate exists.
 */

function item(partial: Partial<ItemPriceInfo>): ItemPriceInfo {
  return {
    name: "Thing",
    icon: null,
    rarity: "Fine",
    tradable: true,
    buyPrice: null,
    sellPrice: null,
    ...partial,
  };
}

describe("valueAccount", () => {
  it("values stacks by source, net of fees, under both selling modes", () => {
    // Sell 120 -> list at 119, fees 6 + 12 = 18, net 101/unit.
    // Buy 100 -> instant net 100 - (5 + 10) = 85/unit.
    const result = valueAccount({
      sources: {
        materials: [{ id: 1, count: 10 }],
        bank: [{ id: 1, count: 2 }],
      },
      items: new Map([[1, item({ buyPrice: 100, sellPrice: 120 })]]),
      wallet: [],
      currencyValues: new Map(),
    });
    expect(result.sources).toHaveLength(2);
    expect(result.sources[0]).toMatchObject({
      source: "materials",
      listValue: 1010,
      instantValue: 850,
      pricedUnits: 10,
      unpricedUnits: 0,
    });
    expect(result.itemsListValue).toBe(1212);
    expect(result.itemsInstantValue).toBe(1020);
    expect(result.totalListValue).toBe(1212);
    expect(result.topHoldings[0]).toMatchObject({
      id: 1,
      count: 12,
      listUnit: 101,
      instantUnit: 85,
      sources: { materials: 10, bank: 2 },
    });
  });

  it("counts bound, non-tradable, and unknown items as unpriced", () => {
    const result = valueAccount({
      sources: {
        bank: [
          { id: 1, count: 3, binding: "Account" },
          { id: 1, count: 2 },
          { id: 2, count: 4, binding: "Character" },
          // Stale price row on a non-tradable item: still unpriced.
          { id: 3, count: 5 },
          // Not in the catalog at all.
          { id: 4, count: 6 },
          { id: 5, count: 0 },
        ],
      },
      items: new Map([
        [1, item({ buyPrice: 100, sellPrice: 120 })],
        [2, item({ buyPrice: 100, sellPrice: 120 })],
        [3, item({ tradable: false, buyPrice: 100, sellPrice: 120 })],
      ]),
      wallet: [],
      currencyValues: new Map(),
    });
    expect(result.itemsListValue).toBe(202);
    expect(result.unpricedUnits).toBe(3 + 4 + 5 + 6);
    expect(result.unpricedDistinct).toBe(4);
    expect(result.boundUnits).toBe(7);
    expect(result.boundDistinct).toBe(2);
    // The partially bound item shows valued and bound counts apart.
    expect(result.topHoldings).toHaveLength(1);
    expect(result.topHoldings[0]).toMatchObject({ count: 2, boundCount: 3 });
    expect(result.sources[0]).toMatchObject({
      totalUnits: 20,
      distinctItems: 4,
      pricedUnits: 2,
    });
  });

  it("prices a one-sided quote on that side only", () => {
    const result = valueAccount({
      sources: {
        shared: [
          { id: 1, count: 2 },
          { id: 2, count: 1 },
        ],
      },
      items: new Map([
        [1, item({ buyPrice: 100, sellPrice: null })],
        [2, item({ buyPrice: null, sellPrice: 120 })],
      ]),
      wallet: [],
      currencyValues: new Map(),
    });
    expect(result.itemsInstantValue).toBe(170);
    expect(result.itemsListValue).toBe(101);
    expect(result.unpricedUnits).toBe(0);
  });

  it("values wallet currencies only where a rate is known", () => {
    const result = valueAccount({
      sources: {},
      items: new Map(),
      wallet: [
        { currencyId: 1, name: "Coin", slug: "coin", amount: 123_456 },
        // 50,000 karma at 1/200 c each = 250c.
        { currencyId: 2, name: "Karma", slug: "karma", amount: 50_000 },
        { currencyId: 3, name: "Laurel", slug: "laurel", amount: 10 },
        { currencyId: 999, name: "Mystery", slug: null, amount: 5 },
        { currencyId: 998, name: "Empty", slug: null, amount: 0 },
      ],
      currencyValues: new Map([
        ["coin", rationalFromInt(1)],
        ["karma", rational(1n, 200n)],
      ]),
    });
    expect(result.walletValue).toBe(123_456 + 250);
    expect(result.totalListValue).toBe(123_706);
    expect(result.totalInstantValue).toBe(123_706);
    // Zero-balance unpriced currencies do not count as missing value.
    expect(result.unpricedCurrencies).toBe(2);
    expect(result.wallet[0]).toMatchObject({ name: "Coin", value: 123_456 });
    expect(result.wallet.at(-1)?.value).toBeNull();
  });

  it("ranks top holdings by list value and respects the limit", () => {
    const result = valueAccount({
      sources: {
        characters: [
          { id: 1, count: 1 },
          { id: 2, count: 100 },
          { id: 3, count: 1 },
        ],
      },
      items: new Map([
        [1, item({ name: "Cheap", buyPrice: 10, sellPrice: 20 })],
        [2, item({ name: "Stack", buyPrice: 10, sellPrice: 20 })],
        [3, item({ name: "Pricey", buyPrice: 900, sellPrice: 1000 })],
      ]),
      wallet: [],
      currencyValues: new Map(),
      topLimit: 2,
    });
    expect(result.topHoldings.map((holding) => holding.name)).toEqual([
      "Stack",
      "Pricey",
    ]);
  });

  it("handles an empty account", () => {
    const result = valueAccount({
      sources: { materials: [], bank: [] },
      items: new Map(),
      wallet: [],
      currencyValues: new Map(),
    });
    expect(result.totalListValue).toBe(0);
    expect(result.topHoldings).toEqual([]);
    expect(result.sources).toHaveLength(2);
  });
});
