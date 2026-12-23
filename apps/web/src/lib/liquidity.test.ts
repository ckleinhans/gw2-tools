import { describe, expect, it } from "vitest";
import { formatRatio, liquidity } from "./liquidity";

describe("liquidity", () => {
  it("flags thin when either side is under 10", () => {
    expect(liquidity(5, 1000).label).toBe("Thin");
    expect(liquidity(1000, 0).thin).toBe(true);
  });
  it("computes supply/demand ratio", () => {
    expect(liquidity(1000, 250).ratio).toBe(4);
    expect(formatRatio(4)).toBe("4.00:1");
    expect(liquidity(100, null).label).toBe("Unknown");
  });
});
