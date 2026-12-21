import { describe, expect, it } from "vitest";

import {
  DEFAULT_PRECURSOR_CHANCE,
  analyticPrecursorSim,
  createSeededRandom,
  expectedForgesToFirst,
  forgesToFirstPercentile,
  monteCarloPrecursorSim,
  probabilityAtLeastOne,
  type PrecursorSimInputs,
} from "./precursor-sim.js";
import { rational, rationalToNumber } from "./rational.js";

// Worked example used across the suite, in copper: a 4g forge (four
// 1g exotics), a 500g precursor, 0.8g back from a failed forge, and a
// 500g bankroll over 120 attempts at the default 0.83% estimate.
const example: PrecursorSimInputs = {
  forgeCostCopper: 40_000,
  precursorValueCopper: 5_000_000,
  consolationValueCopper: 8_000,
  attempts: 120,
  bankrollCopper: 5_000_000,
};

describe("probabilityAtLeastOne", () => {
  it("matches hand-computed coin flips", () => {
    expect(probabilityAtLeastOne(0.5, 0)).toBe(0);
    expect(probabilityAtLeastOne(0.5, 1)).toBeCloseTo(0.5, 12);
    expect(probabilityAtLeastOne(0.5, 2)).toBeCloseTo(0.75, 12);
    expect(probabilityAtLeastOne(0.5, 10)).toBeCloseTo(1 - 0.5 ** 10, 12);
    expect(probabilityAtLeastOne(1, 3)).toBe(1);
  });

  it("stays accurate for tiny chances instead of rounding to zero", () => {
    // 1 - (1 - 1e-9)^1000 is just under 1e-6.
    const result = probabilityAtLeastOne(1e-9, 1000);
    expect(result).toBeGreaterThan(0.999e-6);
    expect(result).toBeLessThan(1e-6);
  });

  it("gives the default-rate headline: ~63% in 120 forges", () => {
    expect(DEFAULT_PRECURSOR_CHANCE).toBe(0.0083);
    expect(probabilityAtLeastOne(DEFAULT_PRECURSOR_CHANCE, 120)).toBeCloseTo(
      0.632,
      3,
    );
  });

  it("rejects impossible chances and attempt counts", () => {
    expect(() => probabilityAtLeastOne(0, 10)).toThrow(RangeError);
    expect(() => probabilityAtLeastOne(1.5, 10)).toThrow(RangeError);
    expect(() => probabilityAtLeastOne(0.5, -1)).toThrow(RangeError);
    expect(() => probabilityAtLeastOne(0.5, 1.5)).toThrow(RangeError);
  });
});

describe("expected forges and percentiles", () => {
  it("mean is 1/chance, median is well below it", () => {
    expect(expectedForgesToFirst(0.0083)).toBeCloseTo(120.48, 2);
    expect(forgesToFirstPercentile(0.0083, 0.5)).toBe(84);
    expect(forgesToFirstPercentile(0.0083, 0.9)).toBe(277);
    expect(forgesToFirstPercentile(0.0083, 0.99)).toBe(553);
    expect(forgesToFirstPercentile(1, 0.5)).toBe(1);
  });

  it("percentile n is the first count whose CDF reaches the quantile", () => {
    for (const quantile of [0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99]) {
      const n = forgesToFirstPercentile(0.0083, quantile);
      expect(probabilityAtLeastOne(0.0083, n)).toBeGreaterThanOrEqual(quantile);
      expect(probabilityAtLeastOne(0.0083, n - 1)).toBeLessThan(quantile);
    }
  });

  it("rejects quantiles outside (0, 1)", () => {
    expect(() => forgesToFirstPercentile(0.01, 0)).toThrow(RangeError);
    expect(() => forgesToFirstPercentile(0.01, 1)).toThrow(RangeError);
  });
});

describe("analyticPrecursorSim", () => {
  it("computes exact rational EV for the worked example", () => {
    const result = analyticPrecursorSim(example);
    // 0.0083 * 5,000,000 + 0.9917 * 8,000 = 41,500 + 7,933.6.
    expect(result.expectedValuePerForge).toEqual(rational(247_168n, 5n));
    expect(result.expectedProfitPerForge).toEqual(rational(47_168n, 5n));
    expect(result.expectedProfitTotal).toEqual(rational(47_168n * 24n, 1n));
    expect(result.expectedPrecursors).toBeCloseTo(0.996, 12);
    expect(result.probabilityNone).toBeCloseTo(
      1 - result.probabilityAtLeastOne,
      12,
    );
  });

  it("expected net cost to first precursor nets out consolation", () => {
    const result = analyticPrecursorSim(example);
    // (40,000 - 0.9917 * 8,000) / 0.0083 = 32,066.4 / 0.0083.
    expect(rationalToNumber(result.expectedNetCostToFirst)).toBeCloseTo(
      32_066.4 / 0.0083,
      6,
    );
    // And it is below the 500g precursor value at these inputs, which
    // is exactly why the expected profit above is positive.
    expect(rationalToNumber(result.expectedNetCostToFirst)).toBeLessThan(
      example.precursorValueCopper,
    );
  });

  it("break-even chance solves EV = forge cost", () => {
    const result = analyticPrecursorSim(example);
    // (40,000 - 8,000) / (5,000,000 - 8,000).
    expect(result.breakEvenChance).toBeCloseTo(32_000 / 4_992_000, 12);
    const atBreakEven = analyticPrecursorSim({
      ...example,
      chance: result.breakEvenChance!,
    });
    expect(rationalToNumber(atBreakEven.expectedProfitPerForge)).toBeCloseTo(
      0,
      6,
    );
  });

  it("break-even is null when even a guaranteed precursor loses money", () => {
    const result = analyticPrecursorSim({
      ...example,
      forgeCostCopper: 6_000_000,
    });
    expect(result.breakEvenChance).toBeNull();
  });

  it("break-even is zero when consolation alone covers the cost", () => {
    const result = analyticPrecursorSim({
      ...example,
      consolationValueCopper: 40_000,
    });
    expect(result.breakEvenChance).toBe(0);
  });

  it("probability profitable matches a brute-force coin flip", () => {
    // 2 forges at 50%, cost 100, precursor 300, no consolation:
    // profit is positive with 1+ precursors, probability 3/4.
    const result = analyticPrecursorSim({
      forgeCostCopper: 100,
      precursorValueCopper: 300,
      chance: 0.5,
      attempts: 2,
      bankrollCopper: 1_000_000,
    });
    expect(result.probabilityProfitable).toBeCloseTo(0.75, 12);
    // Exactly break-even outcomes do not count as profit: 1 precursor
    // in 2 forges at value 200 nets 0, so only 2 precursors (1/4) win.
    const breakEven = analyticPrecursorSim({
      forgeCostCopper: 100,
      precursorValueCopper: 200,
      chance: 0.5,
      attempts: 2,
      bankrollCopper: 1_000_000,
    });
    expect(breakEven.probabilityProfitable).toBeCloseTo(0.25, 12);
  });

  it("standard deviation reflects the all-or-nothing spread", () => {
    const result = analyticPrecursorSim(example);
    const perForge = Math.sqrt(0.0083 * 0.9917) * (5_000_000 - 8_000);
    expect(result.profitStdDevPerForgeCopper).toBeCloseTo(perForge, 6);
    expect(result.profitStdDevTotalCopper).toBeCloseTo(
      Math.sqrt(120) * perForge,
      6,
    );
    // One forge's spread dwarfs its expected profit: variance is brutal.
    expect(result.profitStdDevPerForgeCopper).toBeGreaterThan(
      40 * rationalToNumber(result.expectedProfitPerForge),
    );
  });

  it("bankroll coverage credits consolation after each failure", () => {
    // 500g bankroll, 4g cost, 0.8g back: drain 3.2g per failure, so
    // floor((500 - 4) / 3.2) + 1 = 156 forges before the money runs out.
    const result = analyticPrecursorSim(example);
    expect(result.forgesBankrollCovers).toBe(156);
    expect(result.ruinProbability).toBeCloseTo(0.9917 ** 156, 12);
    expect(result.ruinProbability).toBeGreaterThan(0.27);
    expect(result.ruinProbability).toBeLessThan(0.28);
    // Guaranteeing 120 attempts needs 4 + 119 * 3.2 = 384.8g.
    expect(result.requiredBankrollCopper).toBe(3_848_000);
    expect(result.bankrollShortfallCopper).toBe(0);
  });

  it("a short bankroll covers fewer forges and reports the shortfall", () => {
    const result = analyticPrecursorSim({
      ...example,
      bankrollCopper: 400_000,
    });
    // floor((40 - 4) / 3.2) + 1 = 12 forges; ruin is 0.9917^12 ~ 90%.
    expect(result.forgesBankrollCovers).toBe(12);
    expect(result.ruinProbability).toBeCloseTo(0.9917 ** 12, 12);
    expect(result.bankrollShortfallCopper).toBe(3_848_000 - 400_000);
  });

  it("bankroll below one forge cost is ruin before starting", () => {
    const result = analyticPrecursorSim({
      ...example,
      bankrollCopper: 39_999,
    });
    expect(result.forgesBankrollCovers).toBe(0);
    expect(result.ruinProbability).toBe(1);
  });

  it("consolation covering the cost means the bankroll never drains", () => {
    const result = analyticPrecursorSim({
      ...example,
      consolationValueCopper: 40_000,
    });
    expect(result.forgesBankrollCovers).toBe(Number.POSITIVE_INFINITY);
    expect(result.ruinProbability).toBe(0);
    expect(result.requiredBankrollCopper).toBe(40_000);
  });

  it("certain precursor: every summary collapses to one forge", () => {
    const result = analyticPrecursorSim({ ...example, chance: 1 });
    expect(result.probabilityAtLeastOne).toBe(1);
    expect(result.expectedForgesToFirst).toBe(1);
    expect(result.forgesToFirstPercentiles.p99).toBe(1);
    expect(result.ruinProbability).toBe(0);
    expect(result.probabilityProfitable).toBe(1);
  });

  it("zero attempts is a valid, empty plan", () => {
    const result = analyticPrecursorSim({ ...example, attempts: 0 });
    expect(result.probabilityAtLeastOne).toBe(0);
    expect(result.expectedPrecursors).toBe(0);
    expect(result.probabilityProfitable).toBe(0);
    expect(result.requiredBankrollCopper).toBe(0);
  });

  it("rejects invalid inputs instead of returning nonsense", () => {
    expect(() =>
      analyticPrecursorSim({ ...example, forgeCostCopper: -1 }),
    ).toThrow(RangeError);
    expect(() =>
      analyticPrecursorSim({ ...example, precursorValueCopper: Number.NaN }),
    ).toThrow(RangeError);
    expect(() => analyticPrecursorSim({ ...example, chance: 0 })).toThrow(
      RangeError,
    );
    expect(() =>
      analyticPrecursorSim({ ...example, attempts: 100_001 }),
    ).toThrow(RangeError);
    expect(() =>
      analyticPrecursorSim({ ...example, bankrollCopper: -5 }),
    ).toThrow(RangeError);
  });
});

describe("createSeededRandom", () => {
  it("is deterministic per seed and stays in [0, 1)", () => {
    const a = createSeededRandom(42);
    const b = createSeededRandom(42);
    const streamA = Array.from({ length: 100 }, () => a());
    const streamB = Array.from({ length: 100 }, () => b());
    expect(streamA).toEqual(streamB);
    for (const value of streamA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    const c = createSeededRandom(43);
    expect(Array.from({ length: 100 }, () => c())).not.toEqual(streamA);
  });

  it("rejects non-integer seeds", () => {
    expect(() => createSeededRandom(1.5)).toThrow(RangeError);
  });
});

describe("monteCarloPrecursorSim", () => {
  it("same seed reproduces the exact same summary", () => {
    const first = monteCarloPrecursorSim(example, { trials: 500, seed: 7 });
    const second = monteCarloPrecursorSim(example, { trials: 500, seed: 7 });
    expect(second).toEqual(first);
    const other = monteCarloPrecursorSim(example, { trials: 500, seed: 8 });
    expect(other.meanProfitCopper).not.toBe(first.meanProfitCopper);
  });

  it("tracks the analytic answers at scale", () => {
    const analytic = analyticPrecursorSim(example);
    const sim = monteCarloPrecursorSim(example, {
      trials: 20_000,
      seed: 42,
    });
    expect(sim.meanPrecursors).toBeCloseTo(analytic.expectedPrecursors, 1);
    expect(sim.probabilityAtLeastOne).toBeCloseTo(
      analytic.probabilityAtLeastOne,
      1,
    );
    expect(sim.probabilityNone).toBeCloseTo(analytic.probabilityNone, 1);
    // Mean profit is noisy (that is the subject of this tool), so the
    // tolerance is a wide band around the analytic total.
    const analyticMean = rationalToNumber(analytic.expectedProfitTotal);
    expect(Math.abs(sim.meanProfitCopper - analyticMean)).toBeLessThan(600_000);
    // The distribution is bimodal: the bottom ~37% of trials get no
    // precursor and lose the full net cost, while one precursor more
    // than covers 120 forges at these prices.
    expect(sim.profitPercentiles.p25).toBeLessThan(0);
    expect(sim.profitPercentiles.p50).toBeGreaterThan(0);
    expect(sim.profitPercentiles.p95).toBeGreaterThan(0);
    expect(sim.minProfitCopper).toBeLessThanOrEqual(sim.profitPercentiles.p5);
    expect(sim.maxProfitCopper).toBeGreaterThanOrEqual(
      sim.profitPercentiles.p95,
    );
    expect(sim.medianForgesToFirstAmongSuccesses).not.toBeNull();
    expect(sim.medianForgesToFirstAmongSuccesses!).toBeLessThan(
      analytic.expectedForgesToFirst,
    );
  });

  it("a bankroll that cannot afford one forge ruins every trial", () => {
    const sim = monteCarloPrecursorSim(
      { ...example, bankrollCopper: 1_000 },
      { trials: 100, seed: 1 },
    );
    expect(sim.meanForgesCompleted).toBe(0);
    expect(sim.meanProfitCopper).toBe(0);
    expect(sim.stoppedEarlyRate).toBe(1);
    expect(sim.ruinBeforeFirstPrecursorRate).toBe(1);
    expect(sim.probabilityAtLeastOne).toBe(0);
    expect(sim.meanForgesToFirstAmongSuccesses).toBeNull();
    expect(sim.medianForgesToFirstAmongSuccesses).toBeNull();
  });

  it("stops early when the bankroll drains, and counts it as ruin", () => {
    // 40g bankroll covers 12 failed forges; 120 attempts planned.
    const sim = monteCarloPrecursorSim(
      { ...example, bankrollCopper: 400_000 },
      { trials: 2_000, seed: 3 },
    );
    expect(sim.stoppedEarlyRate).toBeGreaterThan(0.8);
    expect(sim.ruinBeforeFirstPrecursorRate).toBeGreaterThan(0.8);
    expect(sim.meanForgesCompleted).toBeLessThan(30);
  });

  it("certain precursor pays out every forge", () => {
    const sim = monteCarloPrecursorSim(
      { ...example, chance: 1, attempts: 5 },
      { trials: 50, seed: 9 },
    );
    expect(sim.meanPrecursors).toBe(5);
    expect(sim.probabilityAtLeastOne).toBe(1);
    expect(sim.probabilityProfitable).toBe(1);
    expect(sim.meanProfitCopper).toBe(5 * (5_000_000 - 40_000));
    expect(sim.medianForgesToFirstAmongSuccesses).toBe(1);
    expect(sim.stoppedEarlyRate).toBe(0);
  });

  it("rejects invalid trial counts", () => {
    expect(() =>
      monteCarloPrecursorSim(example, { trials: 0, seed: 1 }),
    ).toThrow(RangeError);
    expect(() =>
      monteCarloPrecursorSim(example, { trials: 200_001, seed: 1 }),
    ).toThrow(RangeError);
  });
});
