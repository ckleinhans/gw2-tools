/**
 * Combining bag/salvage yield observations from multiple sources
 * without double-counting.
 *
 * The same drop can be described by several sources (wiki drop-rate
 * research, an operator-supplied curated file, a guaranteed-contents
 * record). Summing those rows would count one drop two or three
 * times, so EV code resolves each (container, drop) and each
 * (salvage target, kit, result) to ONE canonical observation first.
 *
 * Resolution is deterministic priority, not a weighted average:
 * sources are not known to be independent (curated datasets are
 * often built from the same community research), and averaging
 * correlated estimates would manufacture precision. The winner is
 * the observation with the highest score:
 *
 *   score = (sampleSize ?? 25) * recency * methodMatch
 *
 * - Larger samples win: they are the main quality signal we have.
 * - Recency decays with a two-year half-life from `observedAt`
 *   (when the data was measured, not when it was imported). An
 *   unknown observation date gets a neutral 0.8 factor instead of
 *   pretending the import date is the measurement date.
 * - When the caller names a preferred method (e.g. a salvage kit
 *   or opening method), matching observations double and
 *   explicitly different methods halve.
 *
 * Ties break toward the newer observation, then source name, then
 * average count, so resolution is stable across runs.
 */

export interface YieldObservation {
  /** Expected count per opening/salvage. */
  averageCount: number;
  /** Openings/salvages the estimate is based on; null when unknown. */
  sampleSize: number | null;
  /** Provenance label, e.g. "wiki", "gw2treasures", "curated-2026". */
  source: string;
  /** When the yield was measured; null when unknown. */
  observedAt?: Date | string | null;
  /** How it was measured, when recorded. */
  method?: string | null;
}

export type YieldConfidence = "high" | "medium" | "low" | "unknown";

export interface ResolvedYield<T extends YieldObservation> {
  /** The canonical observation EV math should use. */
  winner: T;
  /** Every source that described this drop, sorted. */
  sources: string[];
  /** How many observations competed for this drop. */
  observationCount: number;
  confidence: YieldConfidence;
  /** Winner was measured more than a year ago. */
  stale: boolean;
}

export interface ResolveYieldOptions {
  /** Logical "now" for recency/staleness. Defaults to wall clock. */
  now?: Date;
  /** Preferred measurement method; see scoring rules above. */
  preferredMethod?: string;
}

const DAY_MS = 86_400_000;
/** Sample assumed when a source reports none: weak, not zero. */
const UNKNOWN_SAMPLE = 25;
/** Recency factor when the observation date is unknown. */
const UNKNOWN_AGE_FACTOR = 0.8;
/** Observations older than this are labeled stale. */
export const YIELD_STALE_AFTER_DAYS = 365;

function observedTime(observation: YieldObservation): number | null {
  if (!observation.observedAt) return null;
  const time =
    observation.observedAt instanceof Date
      ? observation.observedAt.getTime()
      : Date.parse(observation.observedAt);
  return Number.isFinite(time) ? time : null;
}

export function yieldScore(
  observation: YieldObservation,
  options: ResolveYieldOptions = {},
): number {
  const now = (options.now ?? new Date()).getTime();
  const sample =
    observation.sampleSize !== null && observation.sampleSize > 0
      ? observation.sampleSize
      : UNKNOWN_SAMPLE;
  const observed = observedTime(observation);
  const recency =
    observed === null
      ? UNKNOWN_AGE_FACTOR
      : Math.pow(0.5, Math.max(0, now - observed) / (730 * DAY_MS));
  let methodFactor = 1;
  if (options.preferredMethod) {
    if (observation.method === options.preferredMethod) methodFactor = 2;
    else if (observation.method) methodFactor = 0.5;
  }
  return sample * recency * methodFactor;
}

export function yieldConfidence(
  observation: YieldObservation,
): YieldConfidence {
  const sample = observation.sampleSize;
  if (sample === null || sample <= 0) return "unknown";
  if (sample >= 1000) return "high";
  if (sample >= 100) return "medium";
  return "low";
}

function compareObservations<T extends YieldObservation>(
  a: T,
  b: T,
  options: ResolveYieldOptions,
): number {
  const scoreDiff = yieldScore(b, options) - yieldScore(a, options);
  if (scoreDiff !== 0) return scoreDiff;
  const aTime = observedTime(a) ?? Number.NEGATIVE_INFINITY;
  const bTime = observedTime(b) ?? Number.NEGATIVE_INFINITY;
  if (aTime !== bTime) return bTime - aTime;
  const sourceDiff = a.source.localeCompare(b.source);
  if (sourceDiff !== 0) return sourceDiff;
  return a.averageCount - b.averageCount;
}

/**
 * Resolve observations to one canonical yield per key. `keyOf`
 * identifies the drop (e.g. container + drop item/currency, or
 * salvage target + kit + result); observations sharing a key are
 * competing descriptions of the same drop, never additive.
 */
export function resolveYields<T extends YieldObservation>(
  observations: readonly T[],
  keyOf: (observation: T) => string,
  options: ResolveYieldOptions = {},
): Map<string, ResolvedYield<T>> {
  const now = (options.now ?? new Date()).getTime();
  const groups = new Map<string, T[]>();
  for (const observation of observations) {
    if (
      !Number.isFinite(observation.averageCount) ||
      observation.averageCount <= 0
    ) {
      continue;
    }
    const key = keyOf(observation);
    const group = groups.get(key) ?? [];
    group.push(observation);
    groups.set(key, group);
  }
  const resolved = new Map<string, ResolvedYield<T>>();
  for (const [key, group] of groups) {
    const winner = [...group].sort((a, b) =>
      compareObservations(a, b, options),
    )[0]!;
    const observed = observedTime(winner);
    resolved.set(key, {
      winner,
      sources: [...new Set(group.map((row) => row.source))].sort(),
      observationCount: group.length,
      confidence: yieldConfidence(winner),
      stale:
        observed !== null && now - observed > YIELD_STALE_AFTER_DAYS * DAY_MS,
    });
  }
  return resolved;
}

/**
 * A guaranteed container content with an exact quantity is a yield
 * observation with no sampling error: every opening yields exactly
 * `quantity`. Chance/Choice contents are NOT yields — their
 * probabilities are unknown and must never be invented here; they
 * only flag that EV may be incomplete.
 */
export interface ContainerContentRecord {
  containerItemId: number;
  dropItemId: number | null;
  currencyId: string | null;
  chance: string; // Chance | Choice | Guaranteed | Unknown
  quantityMin: number;
  quantityMax: number;
  source: string;
}

export interface GuaranteedYieldObservation extends YieldObservation {
  containerItemId: number;
  dropItemId: number | null;
  currencyId: string | null;
}

export function guaranteedYieldObservations(
  contents: readonly ContainerContentRecord[],
): GuaranteedYieldObservation[] {
  const out: GuaranteedYieldObservation[] = [];
  for (const content of contents) {
    if (content.chance !== "Guaranteed") continue;
    if (content.quantityMin !== content.quantityMax) continue;
    if (content.quantityMin <= 0) continue;
    if ((content.dropItemId === null) === (content.currencyId === null)) {
      continue;
    }
    out.push({
      containerItemId: content.containerItemId,
      dropItemId: content.dropItemId,
      currencyId: content.currencyId,
      averageCount: content.quantityMin,
      // Exact, not sampled. A large nominal sample lets a guaranteed
      // record win over a noisy estimate of the same drop, while a
      // genuinely large research sample can still outrank it.
      sampleSize: 10_000,
      source: content.source,
      observedAt: null,
      method: "guaranteed container contents",
    });
  }
  return out;
}

export interface ContentsCompleteness {
  /** Chance/Choice contents with no yield observation: EV is partial. */
  missingYieldContents: number;
  /** Yield drops the contents record does not list at all. */
  unlistedYieldDrops: number;
}

/**
 * Cross-check resolved yields against what a container is known to
 * contain. This only flags completeness; it never adjusts counts.
 */
export function contentsCompleteness(
  contents: readonly ContainerContentRecord[],
  yieldDropKeys: ReadonlySet<string>,
): ContentsCompleteness {
  const contentKeys = new Set<string>();
  let missingYieldContents = 0;
  for (const content of contents) {
    const key =
      content.dropItemId !== null
        ? `item:${content.dropItemId}`
        : content.currencyId !== null
          ? `currency:${content.currencyId}`
          : null;
    if (key === null) continue;
    contentKeys.add(key);
    if (
      (content.chance === "Chance" || content.chance === "Choice") &&
      !yieldDropKeys.has(key)
    ) {
      missingYieldContents += 1;
    }
  }
  let unlistedYieldDrops = 0;
  if (contents.length > 0) {
    for (const key of yieldDropKeys) {
      if (!contentKeys.has(key)) unlistedYieldDrops += 1;
    }
  }
  return { missingYieldContents, unlistedYieldDrops };
}
