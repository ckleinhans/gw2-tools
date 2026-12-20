import { describe, expect, it } from "vitest";
import {
  coinsToGems,
  currencyValuesFromEdges,
  gemExchangeSpread,
  gemQuoteFromApi,
  gemsToCoins,
  valueCurrencies,
} from "./currency.js";
import {
  containerExpectedValue,
  drop,
  forgeExpectedValue,
  gambleEconomics,
  salvageExpectedValue,
} from "./ev.js";
import { rational } from "./rational.js";

// Item values in copper: ecto(1)=3000, rare(2)=2500, exotic(3)=20000,
// precursor(4)=5_000_000, mat(5)=100.
const values = new Map([
  [1, rational(3000n)],
  [2, rational(2500n)],
  [3, rational(20000n)],
  [4, rational(5_000_000n)],
  [5, rational(100n)],
]);
const itemValue = (id: number) => values.get(id) ?? null;

describe("salvage EV", () => {
  it("ecto salvage: 0.9 ecto/rare hand fixture", () => {
    // Drops: 0.9 ecto (2700c) + 1.5 mats (150c) = 2850c gross.
    // Kit 36000c/250 uses = 144c. Net 2706. Vs buying rare at 2500: +206.
    const result = salvageExpectedValue(
      [drop({ itemId: 1 }, 0.9), drop({ itemId: 5 }, "1.5")],
      itemValue,
      { kitCost: rational(36000n), uses: 250 },
      { itemCost: rational(2500n) },
    );
    expect(result.expectedValue).toEqual(rational(2850n));
    expect(result.kitCostPerUse).toEqual(rational(144n));
    expect(result.netValue).toEqual(rational(2706n));
    expect(result.profitVsBuy).toEqual(rational(206n));
    expect(result.unpriced).toEqual([]);
  });

  it("unpriced drops are reported, not zeroed silently", () => {
    const result = salvageExpectedValue([drop({ itemId: 999 }, 2)], itemValue, {
      kitCost: rational(0n),
      uses: 1,
    });
    expect(result.expectedValue).toEqual(rational(0n));
    expect(result.unpriced).toHaveLength(1);
  });

  it("invariant: salvage net <= gross, kit cost non-negative", () => {
    const result = salvageExpectedValue(
      [drop({ itemId: 1 }, "0.9")],
      itemValue,
      { kitCost: rational(100n), uses: 3 },
    );
    // 2700 - 100/3 = 8000/3 exactly.
    expect(result.netValue).toEqual(rational(8000n, 3n));
  });
});

describe("container EV", () => {
  it("bag with item + currency drops", () => {
    // 2.5 mats = 250c; 10 karma at 1/2c = 5c; total 255. Cost 200: +55.
    const result = containerExpectedValue(
      [drop({ itemId: 5 }, "2.5"), drop({ currencyId: "karma" }, 10)],
      itemValue,
      {
        currencyValue: (id) => (id === "karma" ? rational(1n, 2n) : null),
        containerCost: rational(200n),
      },
    );
    expect(result.expectedValue).toEqual(rational(255n));
    expect(result.profitVsBuy).toEqual(rational(55n));
  });
});

describe("forge EV", () => {
  it("promotion gamble: rare -> exotic with precursor tail", () => {
    // Outcomes per attempt (4 rares in, simplified to output table):
    // 80% rare back (2500), 19% exotic (20000), 1% precursor (5,000,000).
    // EV = 2000 + 3800 + 50000 = 55800. Input 4*2500=10000. Profit 45800.
    const result = forgeExpectedValue(
      [
        {
          probability: rational(80n, 100n),
          outputs: [{ itemId: 2, count: 1 }],
        },
        {
          probability: rational(19n, 100n),
          outputs: [{ itemId: 3, count: 1 }],
        },
        { probability: rational(1n, 100n), outputs: [{ itemId: 4, count: 1 }] },
      ],
      itemValue,
      rational(10000n),
    );
    expect(result.expectedValue).toEqual(rational(55800n));
    expect(result.profit).toEqual(rational(45800n));
    expect(result.probabilityMass).toEqual(rational(1n));
  });

  it("incomplete outcome table exposes probability mass < 1", () => {
    const result = forgeExpectedValue(
      [{ probability: rational(1n, 2n), outputs: [{ itemId: 5, count: 2 }] }],
      itemValue,
    );
    expect(result.probabilityMass).toEqual(rational(1n, 2n));
    expect(result.expectedValue).toEqual(rational(100n)); // 0.5 * 2 * 100
  });

  it("gamble economics: 1/120 precursor chance", () => {
    // Expected attempts 120. Net per attempt 10000-5800=4200 consolation-
    // adjusted => expected net cost 504,000.
    const result = gambleEconomics(
      rational(1n, 120n),
      rational(10000n),
      rational(5800n),
    );
    expect(result.expectedAttempts).toEqual(rational(120n));
    expect(result.expectedNetCost).toEqual(rational(504000n));
    expect(() => gambleEconomics(rational(0n), rational(1n))).toThrow(
      RangeError,
    );
  });
});

describe("gem exchange", () => {
  it("converts both directions with flooring", () => {
    const sellQuote = gemQuoteFromApi(200); // gems -> coins: 200c/gem
    const buyQuote = gemQuoteFromApi(300); // coins -> gems: 300c/gem
    expect(gemsToCoins(800, sellQuote)).toBe(160000n);
    expect(coinsToGems(100000n, buyQuote)).toBe(333n); // floor(100000/300)
    // Spread: (300-200)/300 = 1/3.
    expect(gemExchangeSpread(sellQuote, buyQuote)).toEqual(rational(1n, 3n));
    expect(() => gemQuoteFromApi(0)).toThrow(RangeError);
  });

  it("fractional coins_per_gem stays exact until flooring", () => {
    const quote = gemQuoteFromApi(212.5);
    expect(gemsToCoins(3, quote)).toBe(637n); // 637.5 floored
  });
});

describe("currency opportunity cost", () => {
  it("best conversion wins; chains resolve", () => {
    // Karma: 1000 -> 400c of mats (0.4c each) or 1000 -> 500c (0.5c each).
    // Laurel: 1 -> 1000 karma => 500c via chain; or direct 1 -> 450c.
    const valuations = valueCurrencies([
      {
        from: "karma",
        inputAmount: rational(1000n),
        outputValueCopper: rational(400n),
        label: "mats",
      },
      {
        from: "karma",
        inputAmount: rational(1000n),
        outputValueCopper: rational(500n),
        label: "best",
      },
      {
        from: "laurel",
        inputAmount: rational(1n),
        outputCurrency: "karma",
        outputAmount: rational(1000n),
      },
      {
        from: "laurel",
        inputAmount: rational(1n),
        outputValueCopper: rational(450n),
      },
    ]);
    expect(valuations.get("karma")?.copperPerUnit).toEqual(rational(1n, 2n));
    expect(valuations.get("karma")?.via).toBe("best");
    expect(valuations.get("laurel")?.copperPerUnit).toEqual(rational(500n));
  });

  it("cycles price nothing instead of looping or inflating", () => {
    const valuations = valueCurrencies([
      {
        from: "a",
        inputAmount: rational(1n),
        outputCurrency: "b",
        outputAmount: rational(2n),
      },
      {
        from: "b",
        inputAmount: rational(1n),
        outputCurrency: "a",
        outputAmount: rational(2n),
      },
      {
        from: "c",
        inputAmount: rational(1n),
        outputCurrency: "a",
        outputAmount: rational(1n),
      },
    ]);
    expect(valuations.get("a")?.copperPerUnit).toBeNull();
    expect(valuations.get("b")?.copperPerUnit).toBeNull();
    expect(valuations.get("c")?.copperPerUnit).toBeNull();
    expect(currencyValuesFromEdges([]).size).toBe(0);
  });

  it("cycle with a copper exit still prices from the exit", () => {
    // a -> b (1:1), b -> a (1:1), b -> 10c. Both a and b worth 10c.
    const valuations = valueCurrencies([
      {
        from: "a",
        inputAmount: rational(1n),
        outputCurrency: "b",
        outputAmount: rational(1n),
      },
      {
        from: "b",
        inputAmount: rational(1n),
        outputCurrency: "a",
        outputAmount: rational(1n),
      },
      {
        from: "b",
        inputAmount: rational(1n),
        outputValueCopper: rational(10n),
      },
    ]);
    expect(valuations.get("b")?.copperPerUnit).toEqual(rational(10n));
    expect(valuations.get("a")?.copperPerUnit).toEqual(rational(10n));
  });
});
