import { describe, expect, it } from "vitest";

import { decodeCraftList, encodeCraftList } from "@/lib/craft-share";
import { PRECURSOR_PRESETS, precursorGamble } from "@/lib/forge-calc";
import { formatCount } from "@/lib/format";

describe("formatCount", () => {
  it("adds thousand separators, including int8 strings from pg", () => {
    expect(formatCount(4329509)).toBe("4,329,509");
    expect(formatCount("10648764")).toBe("10,648,764");
    expect(formatCount(null)).toBe("—");
  });
});

describe("precursor gamble calculator", () => {
  it("matches hand-computed EV at the wiki research rate", () => {
    // 1g inputs, 500g precursor, 0.8g consolation, p = 0.83%.
    const result = precursorGamble({
      inputPriceCopper: 10_000,
      precursorValueCopper: 5_000_000,
      consolationValueCopper: 8_000,
      probability: 0.0083,
      attempts: 120,
    });
    expect(result.attemptCostCopper).toBe(40_000);
    // EV = 0.0083*5,000,000 + 0.9917*8,000 = 49,433.6 -> 49,434.
    expect(result.expectedValueCopper).toBe(49_434);
    expect(result.expectedProfitCopper).toBe(9_434);
    expect(result.expectedAttempts).toBeCloseTo(120.48, 2);
    expect(result.medianAttempts).toBe(84);
    // Net cost = (40,000 - 0.9917*8,000) / 0.0083 = 3,863,422c.
    expect(result.expectedNetCostCopper).toBe(3_863_422);
    expect(result.expectedSavingCopper).toBe(5_000_000 - 3_863_422);
    expect(result.chanceAtLeastOne).toBeCloseTo(1 - Math.pow(0.9917, 120), 10);
  });

  it("presets carry sourced rates in a sane range", () => {
    const byId = new Map(
      PRECURSOR_PRESETS.map((preset) => [preset.id, preset]),
    );
    expect(byId.get("wiki-exotic")?.probability).toBe(0.0083);
    expect(byId.get("older")?.probability).toBeCloseTo(0.00721, 5);
    expect(byId.get("rare")?.probability).toBeCloseTo(0.00166, 5);
    for (const preset of PRECURSOR_PRESETS) {
      expect(preset.source.length).toBeGreaterThan(20);
    }
  });

  it("lower probability raises expected net cost monotonically", () => {
    const base = {
      inputPriceCopper: 10_000,
      precursorValueCopper: 5_000_000,
      consolationValueCopper: 8_000,
      attempts: 100,
    };
    const costs = [0.012, 0.0083, 0.005].map(
      (probability) =>
        precursorGamble({ ...base, probability }).expectedNetCostCopper,
    );
    expect(costs[0]!).toBeLessThan(costs[1]!);
    expect(costs[1]!).toBeLessThan(costs[2]!);
  });
});

describe("craft list share encoding", () => {
  it("round-trips ids and quantities", () => {
    const targets = [
      { itemId: 19683, quantity: 2 },
      { itemId: 19699, quantity: 10 },
    ];
    expect(encodeCraftList(targets)).toBe("19683x2,19699x10");
    expect(decodeCraftList("19683x2,19699x10")).toEqual(targets);
  });

  it("drops malformed entries and merges duplicates with caps", () => {
    expect(decodeCraftList("abc,19683x2,19683x3,-1x5,12x0,7x999999")).toEqual([
      { itemId: 19683, quantity: 5 },
      { itemId: 7, quantity: 10_000 },
    ]);
    expect(decodeCraftList("")).toEqual([]);
    expect(decodeCraftList(null)).toEqual([]);
    expect(decodeCraftList(undefined)).toEqual([]);
  });

  it("caps target count", () => {
    const many = Array.from({ length: 40 }, (_, i) => `${1000 + i}x1`).join(
      ",",
    );
    expect(decodeCraftList(many)).toHaveLength(25);
  });
});
