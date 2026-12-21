/**
 * Precursor-chase simulation math: analytic results for a geometric
 * (independent, constant-chance) Mystic Forge gamble, plus a seeded
 * Monte Carlo that replays the same gamble against a finite bankroll.
 *
 * The default chance, 0.83% per forge, is a player-research estimate
 * for four same-type exotic weapons (average level 75+), summarized on
 * the Guild Wars 2 Wiki "Precursor weapon" page. ArenaNet does not
 * publish the rate and older community estimates differ (~0.72%), so
 * the chance is an input everywhere, never baked into the formulas.
 *
 * Money inputs are copper numbers (the presentation boundary); expected
 * values come back as exact Rationals, following ev.ts. Probabilities,
 * percentiles, and simulated summaries are plain numbers: they are
 * estimates about a random process, not money to settle exactly.
 */
import {
  add,
  div,
  mul,
  rational,
  rationalFromDecimal,
  sub,
  type Rational,
} from "./rational.js";

/** Player-research estimate; see the module comment. Adjustable input. */
export const DEFAULT_PRECURSOR_CHANCE = 0.0083;

/** Analytic attempts cap: the profitable-tail sum is O(attempts). */
export const MAX_SIM_ATTEMPTS = 100_000;
/** Monte Carlo trials cap, so a stray input cannot hang the caller. */
export const MAX_SIM_TRIALS = 200_000;

export interface PrecursorSimInputs {
  /** Full cost of one forge (all inputs), copper. */
  forgeCostCopper: number;
  /** Value of a precursor when one drops, copper (after fees, if selling). */
  precursorValueCopper: number;
  /**
   * Value recovered from a non-precursor outcome, copper: selling,
   * salvaging, or re-forging the returned weapon. Defaults to 0, which
   * is the pessimistic reading; real chases usually recover something.
   */
  consolationValueCopper?: number;
  /** Precursor probability per forge, in (0, 1]. Defaults to 0.83%. */
  chance?: number;
  /** Forges in the session being planned. */
  attempts: number;
  /** Gold set aside for the chase, copper. */
  bankrollCopper: number;
}

export interface ForgesToFirstPercentiles {
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  p99: number;
}

export interface PrecursorAnalyticResult {
  chance: number;
  attempts: number;
  /** Exact expected gross value returned per forge, copper. */
  expectedValuePerForge: Rational;
  /** Exact expected profit per forge (EV minus forge cost), copper. */
  expectedProfitPerForge: Rational;
  /** Exact expected profit over all attempts, copper. */
  expectedProfitTotal: Rational;
  /** attempts * chance; fractional precursors are the point of an average. */
  expectedPrecursors: number;
  probabilityAtLeastOne: number;
  probabilityNone: number;
  /** Mean forges to the first precursor (1 / chance). */
  expectedForgesToFirst: number;
  /** Forges by which the stated share of chases have succeeded. */
  forgesToFirstPercentiles: ForgesToFirstPercentiles;
  /**
   * Exact expected net spend to land one precursor: forge costs minus
   * consolation recovered from the failures along the way. The
   * precursor's own value is not subtracted; compare the two yourself.
   */
  expectedNetCostToFirst: Rational;
  /**
   * Chance at which expected profit per forge is exactly zero, or null
   * when no chance in [0, 1] breaks even (forge cost above even the
   * precursor's value). 0 means consolation alone covers the cost.
   */
  breakEvenChance: number | null;
  /** Standard deviation of profit from a single forge, copper. */
  profitStdDevPerForgeCopper: number;
  /** Standard deviation of total profit over all attempts, copper. */
  profitStdDevTotalCopper: number;
  /**
   * Probability that total profit over `attempts` forges is positive,
   * assuming every attempt happens (bankroll ignored; see ruin below).
   */
  probabilityProfitable: number;
  /**
   * Forges the bankroll can pay for if every one fails, crediting the
   * consolation value after each failure. Infinity when consolation
   * covers the forge cost and the first forge is affordable.
   */
  forgesBankrollCovers: number;
  /**
   * Probability the bankroll runs out before the first precursor,
   * however long that takes: (1 - chance) ^ forgesBankrollCovers.
   * Assumes consolation is actually recovered after each failure and
   * the chase stops at the first precursor.
   */
  ruinProbability: number;
  /** Bankroll needed to guarantee all attempts happen, failures included. */
  requiredBankrollCopper: number;
  /** requiredBankrollCopper minus the bankroll given, floored at 0. */
  bankrollShortfallCopper: number;
}

interface NormalizedInputs {
  forgeCostCopper: number;
  precursorValueCopper: number;
  consolationValueCopper: number;
  chance: number;
  attempts: number;
  bankrollCopper: number;
}

function requireCopper(name: string, value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `precursor-sim: ${name} must be a finite, non-negative copper amount: ${value}`,
    );
  }
  return value;
}

function requireChance(chance: number): number {
  if (!Number.isFinite(chance) || chance <= 0 || chance > 1) {
    throw new RangeError(`precursor-sim: chance must be in (0, 1]: ${chance}`);
  }
  return chance;
}

function normalize(inputs: PrecursorSimInputs): NormalizedInputs {
  if (
    !Number.isSafeInteger(inputs.attempts) ||
    inputs.attempts < 0 ||
    inputs.attempts > MAX_SIM_ATTEMPTS
  ) {
    throw new RangeError(
      `precursor-sim: attempts must be an integer in [0, ${MAX_SIM_ATTEMPTS}]: ${inputs.attempts}`,
    );
  }
  return {
    forgeCostCopper: requireCopper("forgeCostCopper", inputs.forgeCostCopper),
    precursorValueCopper: requireCopper(
      "precursorValueCopper",
      inputs.precursorValueCopper,
    ),
    consolationValueCopper: requireCopper(
      "consolationValueCopper",
      inputs.consolationValueCopper ?? 0,
    ),
    chance: requireChance(inputs.chance ?? DEFAULT_PRECURSOR_CHANCE),
    attempts: inputs.attempts,
    bankrollCopper: requireCopper("bankrollCopper", inputs.bankrollCopper),
  };
}

/**
 * Probability of at least one precursor in `attempts` independent
 * forges. Uses expm1/log1p so tiny chances do not round to zero.
 */
export function probabilityAtLeastOne(
  chance: number,
  attempts: number,
): number {
  requireChance(chance);
  if (!Number.isSafeInteger(attempts) || attempts < 0) {
    throw new RangeError(
      `precursor-sim: attempts must be a non-negative integer: ${attempts}`,
    );
  }
  if (attempts === 0) return 0;
  if (chance === 1) return 1;
  return -Math.expm1(attempts * Math.log1p(-chance));
}

/** Mean forges to the first precursor. The median is much lower. */
export function expectedForgesToFirst(chance: number): number {
  return 1 / requireChance(chance);
}

/**
 * Smallest forge count by which a share `quantile` of chases have seen
 * their first precursor (geometric-distribution percentile).
 */
export function forgesToFirstPercentile(
  chance: number,
  quantile: number,
): number {
  requireChance(chance);
  if (!Number.isFinite(quantile) || quantile <= 0 || quantile >= 1) {
    throw new RangeError(
      `precursor-sim: quantile must be in (0, 1): ${quantile}`,
    );
  }
  if (chance === 1) return 1;
  return Math.max(1, Math.ceil(Math.log1p(-quantile) / Math.log1p(-chance)));
}

/** Lanczos log-gamma, for binomial probabilities without overflow. */
function logGamma(x: number): number {
  const coefficients = [
    0.9999999999998099, 676.5203681218851, -1259.1392167224028,
    771.3234287776531, -176.6150291621406, 12.507343278686905,
    -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) {
    return (
      Math.log(Math.PI) - Math.log(Math.sin(Math.PI * x)) - logGamma(1 - x)
    );
  }
  const shifted = x - 1;
  let sum = coefficients[0]!;
  for (let i = 1; i < coefficients.length; i++) {
    sum += coefficients[i]! / (shifted + i);
  }
  const t = shifted + coefficients.length - 1.5;
  return (
    0.5 * Math.log(2 * Math.PI) +
    (shifted + 0.5) * Math.log(t) -
    t +
    Math.log(sum)
  );
}

function binomialPmf(attempts: number, successes: number, chance: number) {
  if (chance === 1) return successes === attempts ? 1 : 0;
  const logPmf =
    logGamma(attempts + 1) -
    logGamma(successes + 1) -
    logGamma(attempts - successes + 1) +
    successes * Math.log(chance) +
    (attempts - successes) * Math.log1p(-chance);
  return Math.exp(logPmf);
}

function probabilityProfitable(inputs: NormalizedInputs): number {
  const { attempts, chance } = inputs;
  if (attempts === 0) return 0;
  let total = 0;
  for (let precursors = 0; precursors <= attempts; precursors++) {
    const profit =
      precursors * inputs.precursorValueCopper +
      (attempts - precursors) * inputs.consolationValueCopper -
      attempts * inputs.forgeCostCopper;
    if (profit > 0) total += binomialPmf(attempts, precursors, chance);
  }
  return Math.min(1, total);
}

/**
 * Forges payable from the bankroll under all failures. Each forge
 * needs the full cost up front; consolation comes back afterwards, so
 * the balance before forge i is bankroll - i * (cost - consolation).
 */
function forgesBankrollCovers(inputs: NormalizedInputs): number {
  const { bankrollCopper, forgeCostCopper, consolationValueCopper } = inputs;
  if (bankrollCopper < forgeCostCopper) return 0;
  const drain = forgeCostCopper - consolationValueCopper;
  if (drain <= 0) return Number.POSITIVE_INFINITY;
  return Math.floor((bankrollCopper - forgeCostCopper) / drain) + 1;
}

function requiredBankroll(inputs: NormalizedInputs): number {
  if (inputs.attempts === 0) return 0;
  const drain = inputs.forgeCostCopper - inputs.consolationValueCopper;
  if (drain <= 0) return inputs.forgeCostCopper;
  return inputs.forgeCostCopper + (inputs.attempts - 1) * drain;
}

/** Closed-form answers for one precursor chase. No randomness involved. */
export function analyticPrecursorSim(
  inputs: PrecursorSimInputs,
): PrecursorAnalyticResult {
  const normalized = normalize(inputs);
  const { chance, attempts } = normalized;

  // Exact EV: the chance enters as the decimal the caller typed
  // (0.0083 means 83/10000), matching ev.ts boundary conversion.
  const p = rationalFromDecimal(String(chance));
  const precursor = rationalFromDecimal(
    String(normalized.precursorValueCopper),
  );
  const consolation = rationalFromDecimal(
    String(normalized.consolationValueCopper),
  );
  const cost = rationalFromDecimal(String(normalized.forgeCostCopper));
  const expectedValuePerForge = add(
    mul(p, precursor),
    mul(sub(rational(1n), p), consolation),
  );
  const expectedProfitPerForge = sub(expectedValuePerForge, cost);
  // E[forges] * cost - E[failures before success] * consolation,
  // with E[forges] = 1/p and E[failures] = (1-p)/p, kept exact.
  const expectedNetCostToFirst = sub(
    mul(div(rational(1n), p), cost),
    mul(div(sub(rational(1n), p), p), consolation),
  );

  const valueGap =
    normalized.precursorValueCopper - normalized.consolationValueCopper;
  let breakEvenChance: number | null = null;
  if (valueGap > 0) {
    const raw =
      (normalized.forgeCostCopper - normalized.consolationValueCopper) /
      valueGap;
    breakEvenChance = raw <= 0 ? 0 : raw <= 1 ? raw : null;
  } else if (normalized.consolationValueCopper >= normalized.forgeCostCopper) {
    breakEvenChance = 0;
  }

  const covers = forgesBankrollCovers(normalized);
  const required = requiredBankroll(normalized);
  const atLeastOne = probabilityAtLeastOne(chance, attempts);
  const profitStdDevPerForgeCopper =
    Math.sqrt(chance * (1 - chance)) * Math.abs(valueGap);

  return {
    chance,
    attempts,
    expectedValuePerForge,
    expectedProfitPerForge,
    expectedProfitTotal: mul(
      rational(BigInt(attempts)),
      expectedProfitPerForge,
    ),
    expectedPrecursors: attempts * chance,
    probabilityAtLeastOne: atLeastOne,
    probabilityNone: 1 - atLeastOne,
    expectedForgesToFirst: expectedForgesToFirst(chance),
    forgesToFirstPercentiles: {
      p10: forgesToFirstPercentile(chance, 0.1),
      p25: forgesToFirstPercentile(chance, 0.25),
      p50: forgesToFirstPercentile(chance, 0.5),
      p75: forgesToFirstPercentile(chance, 0.75),
      p90: forgesToFirstPercentile(chance, 0.9),
      p95: forgesToFirstPercentile(chance, 0.95),
      p99: forgesToFirstPercentile(chance, 0.99),
    },
    expectedNetCostToFirst,
    breakEvenChance,
    profitStdDevPerForgeCopper,
    profitStdDevTotalCopper: Math.sqrt(attempts) * profitStdDevPerForgeCopper,
    probabilityProfitable: probabilityProfitable(normalized),
    forgesBankrollCovers: covers,
    ruinProbability:
      covers === 0
        ? 1
        : covers === Number.POSITIVE_INFINITY || chance === 1
          ? 0
          : Math.exp(covers * Math.log1p(-chance)),
    requiredBankrollCopper: required,
    bankrollShortfallCopper: Math.max(0, required - normalized.bankrollCopper),
  };
}

/**
 * mulberry32: small, fast, seedable PRNG. Same seed, same stream, on
 * every platform, which is what makes a simulation result shareable
 * and testable. Not suitable for anything security-shaped.
 */
export function createSeededRandom(seed: number): () => number {
  if (!Number.isSafeInteger(seed)) {
    throw new RangeError(`precursor-sim: seed must be an integer: ${seed}`);
  }
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MonteCarloOptions {
  trials: number;
  seed: number;
}

export interface ProfitPercentiles {
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
}

export interface PrecursorMonteCarloResult {
  trials: number;
  seed: number;
  meanPrecursors: number;
  probabilityAtLeastOne: number;
  probabilityNone: number;
  /** Share of trials ending with more gold than they started with. */
  probabilityProfitable: number;
  meanProfitCopper: number;
  profitPercentiles: ProfitPercentiles;
  minProfitCopper: number;
  maxProfitCopper: number;
  meanForgesCompleted: number;
  /** Share of trials that could not afford all planned attempts. */
  stoppedEarlyRate: number;
  /**
   * Share of trials where the bankroll ran out before the first
   * precursor, within the planned attempts. The analytic
   * ruinProbability has no attempts cap, so the two can differ.
   */
  ruinBeforeFirstPrecursorRate: number;
  /** Among trials that got one; null when no trial did. */
  meanForgesToFirstAmongSuccesses: number | null;
  medianForgesToFirstAmongSuccesses: number | null;
}

/** Linear-interpolation percentile of an ascending-sorted sample. */
function samplePercentile(sorted: readonly number[], quantile: number) {
  if (sorted.length === 1) return sorted[0]!;
  const position = quantile * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower]!;
  const fraction = position - lower;
  return sorted[lower]! * (1 - fraction) + sorted[upper]! * fraction;
}

/**
 * Replay the chase `trials` times. Each trial starts with the
 * bankroll, pays the forge cost up front, and credits the precursor
 * or consolation value after each forge, so a precursor can fund
 * later attempts. A trial stops early when the balance cannot cover
 * the next forge; leftover balance counts toward its profit.
 */
export function monteCarloPrecursorSim(
  inputs: PrecursorSimInputs,
  options: MonteCarloOptions,
): PrecursorMonteCarloResult {
  const normalized = normalize(inputs);
  if (
    !Number.isSafeInteger(options.trials) ||
    options.trials < 1 ||
    options.trials > MAX_SIM_TRIALS
  ) {
    throw new RangeError(
      `precursor-sim: trials must be an integer in [1, ${MAX_SIM_TRIALS}]: ${options.trials}`,
    );
  }
  const random = createSeededRandom(options.seed);
  const { trials } = options;

  const profits: number[] = [];
  const forgesToFirst: number[] = [];
  let totalPrecursors = 0;
  let trialsWithPrecursor = 0;
  let profitableTrials = 0;
  let totalForgesCompleted = 0;
  let stoppedEarlyTrials = 0;
  let ruinedTrials = 0;

  for (let trial = 0; trial < trials; trial++) {
    let balance = normalized.bankrollCopper;
    let precursors = 0;
    let completed = 0;
    let firstAt: number | null = null;
    while (completed < normalized.attempts) {
      if (balance < normalized.forgeCostCopper) break;
      balance -= normalized.forgeCostCopper;
      completed++;
      if (random() < normalized.chance) {
        precursors++;
        balance += normalized.precursorValueCopper;
        firstAt ??= completed;
      } else {
        balance += normalized.consolationValueCopper;
      }
    }
    const profit = balance - normalized.bankrollCopper;
    profits.push(profit);
    totalPrecursors += precursors;
    totalForgesCompleted += completed;
    if (precursors > 0) trialsWithPrecursor++;
    if (profit > 0) profitableTrials++;
    if (completed < normalized.attempts) {
      stoppedEarlyTrials++;
      if (firstAt === null) ruinedTrials++;
    }
    if (firstAt !== null) forgesToFirst.push(firstAt);
  }

  profits.sort((a, b) => a - b);
  forgesToFirst.sort((a, b) => a - b);
  const meanProfit = profits.reduce((sum, profit) => sum + profit, 0) / trials;

  return {
    trials,
    seed: options.seed,
    meanPrecursors: totalPrecursors / trials,
    probabilityAtLeastOne: trialsWithPrecursor / trials,
    probabilityNone: 1 - trialsWithPrecursor / trials,
    probabilityProfitable: profitableTrials / trials,
    meanProfitCopper: meanProfit,
    profitPercentiles: {
      p5: samplePercentile(profits, 0.05),
      p25: samplePercentile(profits, 0.25),
      p50: samplePercentile(profits, 0.5),
      p75: samplePercentile(profits, 0.75),
      p95: samplePercentile(profits, 0.95),
    },
    minProfitCopper: profits[0]!,
    maxProfitCopper: profits[profits.length - 1]!,
    meanForgesCompleted: totalForgesCompleted / trials,
    stoppedEarlyRate: stoppedEarlyTrials / trials,
    ruinBeforeFirstPrecursorRate: ruinedTrials / trials,
    meanForgesToFirstAmongSuccesses:
      forgesToFirst.length === 0
        ? null
        : forgesToFirst.reduce((sum, n) => sum + n, 0) / forgesToFirst.length,
    medianForgesToFirstAmongSuccesses:
      forgesToFirst.length === 0 ? null : samplePercentile(forgesToFirst, 0.5),
  };
}
