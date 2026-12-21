/**
 * Velocity estimates from listed-quantity snapshots.
 *
 * The trading post does not publish sales. What we can see is how the
 * total listed quantity changes between snapshots: when sell listings
 * shrink, some of those units probably sold (others were delisted or
 * expired); when buy orders shrink, some probably filled (others were
 * cancelled). So this module estimates an upper-ish bound on units
 * moving per day from quantity declines, and says so in its naming:
 * these are estimates, never observed sales.
 *
 * Method, per side of the book:
 * - Walk consecutive snapshots. A decline counts toward units moved;
 *   an increase (a restock / new orders) counts as zero moved for that
 *   interval — sales hidden inside a restock interval are missed, so
 *   heavy restocking biases the estimate down. The restocked amount is
 *   reported so callers can show that.
 * - Intervals longer than `maxGapHours` (default: 3x the median
 *   interval, so a few missed hourly buckets still count but an outage
 *   does not) are skipped entirely: neither their decline nor their
 *   duration enters the rate, because anything could have happened
 *   in between.
 * - The rate is total counted decline / total counted duration,
 *   scaled to a day. No smoothing: with hourly buckets the decline
 *   sum already averages over the window.
 *
 * A null quantity means "no listings/orders on that side" (the price
 * sync stores null rather than a fake zero), so it reads as 0 here.
 * Snapshots with unusable timestamps, and quantities that are negative
 * or non-finite, are dropped rather than guessed at.
 */

export interface QuantityBucket {
  /** Snapshot time: Date, ISO string, or epoch milliseconds. */
  at: Date | string | number;
  /** Total units in buy orders; null = none. */
  buyQuantity: number | null;
  /** Total units in sell listings; null = none. */
  sellQuantity: number | null;
}

export interface VelocityOptions {
  /** Minimum usable intervals before any rate is reported. Default 3. */
  minIntervals?: number;
  /** Minimum counted span, hours, before any rate is reported. Default 6. */
  minSpanHours?: number;
  /**
   * Intervals longer than this are skipped as gaps. Default: 3x the
   * median interval between snapshots.
   */
  maxGapHours?: number;
}

export type VelocityConfidence = "insufficient" | "low" | "medium" | "high";

export interface SideVelocity {
  /** Estimated units per day; null when there is not enough history. */
  unitsPerDay: number | null;
  /** Total counted decline over the counted intervals. */
  declineUnits: number;
  /** Total counted increase (restocks / new orders) — masks movement. */
  restockUnits: number;
  /** Intervals that entered the rate. */
  intervalsUsed: number;
  /** Intervals skipped as gaps. */
  intervalsSkipped: number;
  /** Hours covered by the counted intervals. */
  countedHours: number;
}

export interface VelocityEstimate {
  /** Estimated units sold per day (sell-listing declines). */
  soldPerDay: number | null;
  /** Estimated units bought per day (buy-order declines). */
  boughtPerDay: number | null;
  /** sold + bought; null when either side lacks history. */
  totalPerDay: number | null;
  sell: SideVelocity;
  buy: SideVelocity;
  /** Snapshots that survived cleaning (sorted, deduped). */
  sampleCount: number;
  /** First-to-last snapshot span in hours (0 with <2 samples). */
  spanHours: number;
  /** Counted hours / span hours, 0..1 (0 when span is 0). */
  coverage: number;
  confidence: VelocityConfidence;
}

const HOUR_MS = 3_600_000;

interface CleanBucket {
  atMs: number;
  buy: number;
  sell: number;
}

function cleanQuantity(value: number | null): number | null {
  if (value === null) return 0;
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

function cleanBuckets(buckets: readonly QuantityBucket[]): CleanBucket[] {
  const byTime = new Map<number, CleanBucket>();
  for (const bucket of buckets) {
    const atMs =
      bucket.at instanceof Date
        ? bucket.at.getTime()
        : typeof bucket.at === "number"
          ? bucket.at
          : Date.parse(bucket.at);
    if (!Number.isFinite(atMs)) continue;
    const buy = cleanQuantity(bucket.buyQuantity);
    const sell = cleanQuantity(bucket.sellQuantity);
    if (buy === null || sell === null) continue;
    // Same-timestamp duplicates: the later snapshot wins (a re-sync of
    // the same bucket overwrites, matching the history upsert).
    byTime.set(atMs, { atMs, buy, sell });
  }
  return [...byTime.values()].sort((a, b) => a.atMs - b.atMs);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function estimateSide(
  buckets: readonly CleanBucket[],
  side: "buy" | "sell",
  maxGapMs: number,
  minIntervals: number,
  minSpanHours: number,
): SideVelocity {
  let declineUnits = 0;
  let restockUnits = 0;
  let intervalsUsed = 0;
  let intervalsSkipped = 0;
  let countedMs = 0;
  for (let i = 1; i < buckets.length; i++) {
    const prev = buckets[i - 1]!;
    const curr = buckets[i]!;
    const dtMs = curr.atMs - prev.atMs;
    if (dtMs <= 0) continue; // unreachable after dedupe; defensive
    if (dtMs > maxGapMs) {
      intervalsSkipped++;
      continue;
    }
    const delta = curr[side] - prev[side];
    if (delta < 0) declineUnits += -delta;
    else restockUnits += delta;
    intervalsUsed++;
    countedMs += dtMs;
  }
  const countedHours = countedMs / HOUR_MS;
  const enough = intervalsUsed >= minIntervals && countedHours >= minSpanHours;
  return {
    unitsPerDay: enough ? (declineUnits / countedHours) * 24 : null,
    declineUnits,
    restockUnits,
    intervalsUsed,
    intervalsSkipped,
    countedHours,
  };
}

function confidenceFor(
  estimate: Pick<VelocityEstimate, "sell" | "buy" | "coverage">,
): VelocityConfidence {
  const { sell, buy, coverage } = estimate;
  if (sell.unitsPerDay === null || buy.unitsPerDay === null) {
    return "insufficient";
  }
  const intervals = Math.min(sell.intervalsUsed, buy.intervalsUsed);
  const countedHours = Math.min(sell.countedHours, buy.countedHours);
  // Restocks hide movement; when they dwarf the counted decline the
  // rate is a floor at best, so cap confidence no matter the samples.
  const decline = sell.declineUnits + buy.declineUnits;
  const restock = sell.restockUnits + buy.restockUnits;
  const restockHeavy = restock > Math.max(decline, 1) * 4;
  if (
    !restockHeavy &&
    intervals >= 48 &&
    countedHours >= 48 &&
    coverage >= 0.8
  ) {
    return "high";
  }
  if (intervals >= 12 && countedHours >= 12 && coverage >= 0.5) {
    return "medium";
  }
  return "low";
}

/**
 * Estimate units sold/bought per day from quantity snapshots.
 * Buckets may arrive in any order and mix resolutions; the gap rule
 * adapts to the median spacing unless `maxGapHours` pins it.
 */
export function estimateVelocity(
  buckets: readonly QuantityBucket[],
  options: VelocityOptions = {},
): VelocityEstimate {
  const minIntervals = options.minIntervals ?? 3;
  const minSpanHours = options.minSpanHours ?? 6;
  if (!Number.isSafeInteger(minIntervals) || minIntervals < 1) {
    throw new RangeError(
      `estimateVelocity: minIntervals must be a positive integer: ${minIntervals}`,
    );
  }
  if (!Number.isFinite(minSpanHours) || minSpanHours < 0) {
    throw new RangeError(
      `estimateVelocity: minSpanHours must be non-negative: ${minSpanHours}`,
    );
  }
  if (
    options.maxGapHours !== undefined &&
    (!Number.isFinite(options.maxGapHours) || options.maxGapHours <= 0)
  ) {
    throw new RangeError(
      `estimateVelocity: maxGapHours must be positive: ${options.maxGapHours}`,
    );
  }

  const clean = cleanBuckets(buckets);
  const spanHours =
    clean.length >= 2
      ? (clean[clean.length - 1]!.atMs - clean[0]!.atMs) / HOUR_MS
      : 0;

  let maxGapMs: number;
  if (options.maxGapHours !== undefined) {
    maxGapMs = options.maxGapHours * HOUR_MS;
  } else if (clean.length >= 2) {
    const gaps: number[] = [];
    for (let i = 1; i < clean.length; i++) {
      gaps.push(clean[i]!.atMs - clean[i - 1]!.atMs);
    }
    maxGapMs = median(gaps) * 3;
  } else {
    maxGapMs = 0;
  }

  const sell = estimateSide(
    clean,
    "sell",
    maxGapMs,
    minIntervals,
    minSpanHours,
  );
  const buy = estimateSide(clean, "buy", maxGapMs, minIntervals, minSpanHours);
  const coverage =
    spanHours > 0
      ? Math.min(sell.countedHours, buy.countedHours) / spanHours
      : 0;
  const partial = { sell, buy, coverage };
  return {
    soldPerDay: sell.unitsPerDay,
    boughtPerDay: buy.unitsPerDay,
    totalPerDay:
      sell.unitsPerDay === null || buy.unitsPerDay === null
        ? null
        : sell.unitsPerDay + buy.unitsPerDay,
    sell,
    buy,
    sampleCount: clean.length,
    spanHours,
    coverage,
    confidence: confidenceFor(partial),
  };
}
