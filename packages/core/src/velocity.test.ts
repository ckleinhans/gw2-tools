import { describe, expect, it } from "vitest";

import { estimateVelocity, type QuantityBucket } from "./velocity.js";

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 0, 1);

/** Hourly buckets from [buy, sell] pairs starting at T0. */
function hourly(pairs: ReadonlyArray<readonly [number | null, number | null]>) {
  return pairs.map(([buyQuantity, sellQuantity], i): QuantityBucket => ({
    at: T0 + i * HOUR,
    buyQuantity,
    sellQuantity,
  }));
}

/** `count` hourly buckets declining by `perHour` on both sides. */
function steadyDecline(count: number, perHour: number, start = 10_000) {
  return hourly(
    Array.from({ length: count }, (_, i) => {
      const qty = start - i * perHour;
      return [qty, qty] as const;
    }),
  );
}

describe("estimateVelocity", () => {
  it("steady decline: rate is decline per counted hour, scaled to a day", () => {
    // 25 hourly snapshots, -10/hour each side: 240 units over 24h.
    const result = estimateVelocity(steadyDecline(25, 10));
    expect(result.soldPerDay).toBe(240);
    expect(result.boughtPerDay).toBe(240);
    expect(result.totalPerDay).toBe(480);
    expect(result.sampleCount).toBe(25);
    expect(result.spanHours).toBe(24);
    expect(result.coverage).toBe(1);
    expect(result.sell).toMatchObject({
      declineUnits: 240,
      restockUnits: 0,
      intervalsUsed: 24,
      intervalsSkipped: 0,
      countedHours: 24,
    });
    // 24 intervals / 24h / full coverage: medium, not yet high.
    expect(result.confidence).toBe("medium");
  });

  it("three days of hourly snapshots earns high confidence", () => {
    const result = estimateVelocity(steadyDecline(73, 5));
    expect(result.soldPerDay).toBe(120);
    expect(result.confidence).toBe("high");
  });

  it("restocks count as zero moved and are reported, biasing the rate down", () => {
    // Sell: 1000 -> 900 (100 moved), restock to 2000 (0 counted),
    // -> 1900 (100 moved). 200 over 3 counted hours = 1600/day, even
    // though units surely also sold during the restock hour.
    const buckets = hourly([
      [500, 1000],
      [500, 900],
      [500, 2000],
      [500, 1900],
    ]);
    const result = estimateVelocity(buckets, { minSpanHours: 3 });
    expect(result.soldPerDay).toBe(1600);
    expect(result.sell.restockUnits).toBe(1100);
    expect(result.sell.declineUnits).toBe(200);
    // Flat buy side: a real zero, not missing data.
    expect(result.boughtPerDay).toBe(0);
    expect(result.confidence).toBe("low");
  });

  it("restock-heavy books cap confidence below high", () => {
    // Sawtooth: +5000 restock, then -10/hour. Declines are a small
    // slice of the churn, so even 3 days of data stays medium.
    const pairs: Array<readonly [number, number]> = [];
    let qty = 10_000;
    for (let i = 0; i < 73; i++) {
      pairs.push([qty, qty] as const);
      qty = i % 12 === 11 ? qty + 5000 : qty - 10;
    }
    const result = estimateVelocity(hourly(pairs));
    expect(result.soldPerDay).not.toBeNull();
    expect(result.confidence).toBe("medium");
  });

  it("gaps are skipped: neither decline nor duration counts", () => {
    // Hourly for 7 snapshots (-10/h sell), a 100-hour outage during
    // which sell quantity falls 5000, then hourly again (-10/h).
    const before = steadyDecline(7, 10);
    const after = Array.from({ length: 7 }, (_, i) => ({
      at: T0 + (6 + 100 + i) * HOUR,
      buyQuantity: 9940 - i * 10,
      sellQuantity: 9940 - 5000 - i * 10,
    }));
    const result = estimateVelocity([...before, ...after]);
    // Only the 12 hourly intervals count: 120 units / 12h = 240/day.
    // The 5000-unit outage drop must not inflate the rate.
    expect(result.soldPerDay).toBe(240);
    expect(result.sell.intervalsSkipped).toBe(1);
    expect(result.sell.countedHours).toBe(12);
    expect(result.coverage).toBeCloseTo(12 / 112, 10);
    expect(result.confidence).toBe("low");
  });

  it("a short gap (missed bucket or two) still counts, rate uses real elapsed time", () => {
    // Snapshots at 0h, 1h, 3h, 4h, 5h, 6h, 7h; sell -10 per snapshot
    // step regardless of spacing. Median gap 1h, so the 2h gap counts.
    const atHours = [0, 1, 3, 4, 5, 6, 7];
    const buckets = atHours.map((h, i) => ({
      at: T0 + h * HOUR,
      buyQuantity: 1000,
      sellQuantity: 1000 - i * 10,
    }));
    const result = estimateVelocity(buckets);
    // 60 units over 7 counted hours.
    expect(result.soldPerDay).toBeCloseTo((60 / 7) * 24, 10);
    expect(result.sell.intervalsSkipped).toBe(0);
  });

  it("maxGapHours override pins the gap rule", () => {
    const buckets = hourly([
      [100, 1000],
      [100, 990],
      [100, 980],
      [100, 970],
    ]);
    // 1h intervals all exceed a 30-minute cap: nothing counts.
    const result = estimateVelocity(buckets, { maxGapHours: 0.5 });
    expect(result.soldPerDay).toBeNull();
    expect(result.sell.intervalsSkipped).toBe(3);
    expect(result.confidence).toBe("insufficient");
  });

  it("thin history reports nulls, not a made-up rate", () => {
    expect(estimateVelocity([])).toMatchObject({
      soldPerDay: null,
      boughtPerDay: null,
      totalPerDay: null,
      sampleCount: 0,
      spanHours: 0,
      coverage: 0,
      confidence: "insufficient",
    });
    // Two snapshots an hour apart: below min intervals and span.
    const two = estimateVelocity(
      hourly([
        [100, 100],
        [90, 90],
      ]),
    );
    expect(two.soldPerDay).toBeNull();
    expect(two.confidence).toBe("insufficient");
    // Enough intervals but too short a span (30-minute buckets, 2.5h).
    const short = estimateVelocity(
      Array.from({ length: 6 }, (_, i) => ({
        at: T0 + i * (HOUR / 2),
        buyQuantity: 1000 - i * 10,
        sellQuantity: 1000 - i * 10,
      })),
    );
    expect(short.soldPerDay).toBeNull();
    // Relaxing the minimums lets the same data speak.
    const relaxed = estimateVelocity(
      Array.from({ length: 6 }, (_, i) => ({
        at: T0 + i * (HOUR / 2),
        buyQuantity: 1000 - i * 10,
        sellQuantity: 1000 - i * 10,
      })),
      { minIntervals: 3, minSpanHours: 2 },
    );
    expect(relaxed.soldPerDay).toBe(480); // 50 units / 2.5h * 24
  });

  it("null quantity reads as an empty side, not missing data", () => {
    // Sell listings drain to nothing and stay there; buy side empty
    // the whole time (null in storage).
    const buckets = hourly([
      [null, 240],
      [null, 180],
      [null, 120],
      [null, 60],
      [null, null],
      [null, null],
      [null, null],
      [null, null],
    ]);
    const result = estimateVelocity(buckets);
    // 240 units over 7 counted hours.
    expect(result.soldPerDay).toBeCloseTo((240 / 7) * 24, 10);
    expect(result.boughtPerDay).toBe(0);
  });

  it("unsorted input and duplicate timestamps: sorted, last write wins", () => {
    const ordered = steadyDecline(25, 10);
    const shuffled = [...ordered].reverse();
    // A stale duplicate of the first bucket appended last must win
    // over the original for that timestamp (re-sync overwrite).
    shuffled.push({ at: T0, buyQuantity: 10_000, sellQuantity: 10_240 });
    const result = estimateVelocity(shuffled);
    expect(result.sampleCount).toBe(25);
    // Sell decline grows by the extra 240 in the first interval.
    expect(result.sell.declineUnits).toBe(480);
    expect(result.soldPerDay).toBe(480);
    expect(result.boughtPerDay).toBe(240);
  });

  it("unusable snapshots are dropped, the rest still estimates", () => {
    const buckets: QuantityBucket[] = [
      ...steadyDecline(25, 10),
      { at: "not a date", buyQuantity: 1, sellQuantity: 1 },
      { at: T0 + 100 * HOUR, buyQuantity: -5, sellQuantity: 100 },
      { at: T0 + 101 * HOUR, buyQuantity: Number.NaN, sellQuantity: 100 },
    ];
    const result = estimateVelocity(buckets);
    expect(result.sampleCount).toBe(25);
    expect(result.soldPerDay).toBe(240);
  });

  it("accepts Date and ISO-string timestamps", () => {
    const buckets = steadyDecline(25, 10).map((bucket, i) => ({
      ...bucket,
      at:
        i % 2 === 0
          ? new Date(bucket.at as number)
          : new Date(bucket.at as number).toISOString(),
    }));
    expect(estimateVelocity(buckets).soldPerDay).toBe(240);
  });

  it("daily buckets work: the gap rule adapts to median spacing", () => {
    // 8 daily snapshots, sell -100/day, buy flat.
    const buckets = Array.from({ length: 8 }, (_, i) => ({
      at: T0 + i * 24 * HOUR,
      buyQuantity: 500,
      sellQuantity: 1000 - i * 100,
    }));
    const result = estimateVelocity(buckets);
    expect(result.soldPerDay).toBe(100);
    expect(result.sell.intervalsSkipped).toBe(0);
    expect(result.confidence).toBe("low"); // only 7 intervals
  });

  it("a single huge delisting counts, but confidence stays honest", () => {
    // Flat, then one -9000 cliff (delist/expire, probably not sales),
    // then flat. The estimator cannot tell; it reports the decline
    // and the low interval count keeps confidence low.
    const pairs = Array.from({ length: 8 }, (_, i) => {
      const sell = i < 4 ? 10_000 : 1000;
      return [500, sell] as const;
    });
    const result = estimateVelocity(hourly(pairs));
    expect(result.sell.declineUnits).toBe(9000);
    expect(result.soldPerDay).toBeCloseTo((9000 / 7) * 24, 10);
    expect(result.confidence).toBe("low");
  });

  it("invalid options throw instead of silently misestimating", () => {
    expect(() => estimateVelocity([], { minIntervals: 0 })).toThrow(RangeError);
    expect(() => estimateVelocity([], { minSpanHours: -1 })).toThrow(
      RangeError,
    );
    expect(() => estimateVelocity([], { maxGapHours: 0 })).toThrow(RangeError);
    expect(() => estimateVelocity([], { maxGapHours: Number.NaN })).toThrow(
      RangeError,
    );
  });
});
