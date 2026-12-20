import { describe, expect, it } from "vitest";
import { craftProfit, delta, rankByMetric, spread } from "./market.js";
import { rational } from "./rational.js";

describe("spread (original the original implementation)", () => {
  it("hand fixture: buy 100, sell 200", () => {
    // Buy cost 101, list 199, fees ceil(9.95)=10 + ceil(19.9)=20,
    // net 169, profit 68, roi 68/101, relist fee 10 => 6 relists.
    // Velocity 10/day => profit/day = 68*10/2 = 340.
    const result = spread({ buyPrice: 100n, sellPrice: 200n }, 10);
    expect(result).toMatchObject({
      buyCost: 101n,
      listPrice: 199n,
      netProceeds: 169n,
      profit: 68n,
      relistFee: 10n,
      relistsAffordable: 6n,
    });
    expect(result?.roi).toEqual(rational(68n, 101n));
    expect(result?.profitPerDay).toEqual(rational(340n));
  });

  it("tight spread loses money after fees; no relists affordable", () => {
    // Buy 101, list 109, fees 6+11=17, net 92, profit -9.
    const result = spread({ buyPrice: 100n, sellPrice: 110n });
    expect(result?.profit).toBe(-9n);
    expect(result?.relistsAffordable).toBe(0n);
    expect(result?.profitPerDay).toBeNull();
  });

  it("absent side of book yields null, not NaN", () => {
    expect(spread({ buyPrice: 100n })).toBeNull();
    expect(spread({ sellPrice: 100n })).toBeNull();
    expect(spread(undefined)).toBeNull();
    expect(spread({ buyPrice: 0n, sellPrice: 0n })).toBeNull();
  });
});

describe("delta (original the original implementation)", () => {
  it("absolute and percent movement", () => {
    const up = delta(150n, 100n);
    expect(up.absolute).toBe(50n);
    expect(up.percent).toEqual(rational(1n, 2n));
    // combo = 100*sqrt(0.5) + sqrt(50)/10
    expect(up.combo).toBeCloseTo(100 * Math.SQRT1_2 + Math.sqrt(50) / 10, 10);
    const down = delta(50n, 100n);
    expect(down.percent).toEqual(rational(-1n, 2n));
    expect(down.combo).toBeLessThan(0);
  });

  it("zero historical price: percent null, combo from absolute only", () => {
    const result = delta(100n, 0n);
    expect(result.percent).toBeNull();
    expect(result.combo).toBeCloseTo(1, 10); // sqrt(100)/10
    expect(delta(0n, 0n).combo).toBe(0);
  });
});

describe("craft profit", () => {
  it("profit if sold vs profit if used", () => {
    const quote = { buyPrice: 100n, sellPrice: 200n };
    // Sold: list 199 net 169, cost 100 => +69.
    expect(craftProfit(rational(100n), quote, "list").profit).toEqual(
      rational(69n),
    );
    // Used: replacement cost is buy-order 101 => +1.
    expect(craftProfit(rational(100n), quote, "use").profit).toEqual(
      rational(1n),
    );
    // Instant-sell into 100: net 85 => -15.
    expect(craftProfit(rational(100n), quote, "instant-sell").profit).toEqual(
      rational(-15n),
    );
    // Unpriced: nulls.
    expect(craftProfit(rational(100n), undefined, "list").profit).toBeNull();
    // Zero cost: roi null instead of Infinity.
    expect(craftProfit(rational(0n), quote, "list").roi).toBeNull();
  });
});

describe("ranking", () => {
  it("metric descending, itemId tie-break, nulls dropped, limit applied", () => {
    const ranked = rankByMetric(
      [
        { itemId: 3, metric: rational(10n), payload: "c" },
        { itemId: 1, metric: rational(10n), payload: "a" },
        { itemId: 2, metric: null, payload: "b" },
        { itemId: 4, metric: rational(25n), payload: "d" },
      ],
      2,
    );
    expect(ranked.map((r) => r.itemId)).toEqual([4, 1]);
  });
});
