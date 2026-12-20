/**
 * Expected-value math for chance-based acquisition: Mystic Forge gambles
 * (precursor/clover/promotion), salvage, and container/bag opening.
 *
 * Original equivalents spread float constants through the original implementation
 * (chance_precursor = 0.00720824084, line 52), the original implementation, and
 * the original implementation. Here probabilities and average counts are exact Rationals
 * supplied by the caller (wiki research rows in the DB carry average_count
 * as double precision; convert with rationalFromDecimal at the boundary),
 * and every EV result is an exact Rational copper amount. Callers round
 * once for display.
 *
 * Output valuation is explicit: pass a value function (typically built
 * from solver.sellValue or unitCost) so "sell it" vs "use it" EVs are
 * never silently mixed — the original profit-if-used vs profit-if-sold
 * distinction (the original implementation).
 */
import {
  add,
  div,
  mul,
  rational,
  rationalFromDecimal,
  sub,
  RATIONAL_ZERO,
  type Rational,
} from "./rational.js";
import type { CurrencyId, ItemId } from "./types.js";

/** Exact copper value of one unit of an item; null when unpriced. */
export type ItemValueFn = (itemId: ItemId) => Rational | null;
/** Exact copper value of one unit of a currency; null when unpriced. */
export type CurrencyValueFn = (currencyId: CurrencyId) => Rational | null;

export interface ExpectedDrop {
  itemId?: ItemId;
  currencyId?: CurrencyId;
  /** Expected count per attempt/opening (exact; e.g. 9/10 ecto per rare). */
  averageCount: Rational;
  sampleSize?: number;
  source?: string;
}

/** Convenience constructor from a DB/wiki decimal average. */
export function drop(
  target: { itemId: ItemId } | { currencyId: CurrencyId },
  averageCount: number | string,
  extra?: { sampleSize?: number; source?: string },
): ExpectedDrop {
  return {
    ...target,
    averageCount: rationalFromDecimal(averageCount),
    ...extra,
  };
}

export interface EvResult {
  /** Exact expected gross value per attempt, copper. */
  expectedValue: Rational;
  /** Drops that could not be valued; excluded from expectedValue. */
  unpriced: ExpectedDrop[];
  /** Per-drop contribution, for breakdown display. */
  contributions: { drop: ExpectedDrop; value: Rational | null }[];
}

/**
 * Expected value of a set of average-count drops (salvage results,
 * container contents). Unpriced drops are reported, not silently zeroed
 * into a misleading total — check `unpriced` before trusting the EV.
 */
export function expectedDropValue(
  drops: readonly ExpectedDrop[],
  itemValue: ItemValueFn,
  currencyValue?: CurrencyValueFn,
): EvResult {
  let total = RATIONAL_ZERO;
  const unpriced: ExpectedDrop[] = [];
  const contributions: EvResult["contributions"] = [];
  for (const d of drops) {
    const unit =
      d.itemId !== undefined
        ? itemValue(d.itemId)
        : d.currencyId !== undefined
          ? (currencyValue?.(d.currencyId) ?? null)
          : null;
    if (unit === null) {
      unpriced.push(d);
      contributions.push({ drop: d, value: null });
      continue;
    }
    const value = mul(unit, d.averageCount);
    total = add(total, value);
    contributions.push({ drop: d, value });
  }
  return { expectedValue: total, unpriced, contributions };
}

export interface ForgeOutcome {
  /** Exact probability of this outcome; outcomes should sum to 1. */
  probability: Rational;
  outputs: { itemId: ItemId; count: number }[];
  label?: string;
}

export interface ForgeEvResult extends EvResult {
  /** Sum of outcome probabilities (1 when the table is complete). */
  probabilityMass: Rational;
  /** Expected value minus input cost, when input cost was supplied. */
  profit: Rational | null;
}

/**
 * EV of one Mystic Forge attempt with chance outcomes (e.g. rare->exotic
 * promotion, precursor gamble). Deterministic forge recipes belong in the
 * solver; this is for outcome tables. Probability mass is reported so an
 * incomplete table (mass < 1) is visible instead of silently deflating EV.
 */
export function forgeExpectedValue(
  outcomes: readonly ForgeOutcome[],
  itemValue: ItemValueFn,
  inputCost?: Rational,
): ForgeEvResult {
  let total = RATIONAL_ZERO;
  let mass = RATIONAL_ZERO;
  const unpriced: ExpectedDrop[] = [];
  const contributions: EvResult["contributions"] = [];
  for (const outcome of outcomes) {
    mass = add(mass, outcome.probability);
    for (const output of outcome.outputs) {
      const averageCount = mul(
        outcome.probability,
        rational(BigInt(output.count)),
      );
      const d: ExpectedDrop = { itemId: output.itemId, averageCount };
      const unit = itemValue(output.itemId);
      if (unit === null) {
        unpriced.push(d);
        contributions.push({ drop: d, value: null });
        continue;
      }
      const value = mul(unit, averageCount);
      total = add(total, value);
      contributions.push({ drop: d, value });
    }
  }
  return {
    expectedValue: total,
    unpriced,
    contributions,
    probabilityMass: mass,
    profit: inputCost === undefined ? null : sub(total, inputCost),
  };
}

/**
 * Gamble economics for a target outcome with per-attempt probability p:
 * expected attempts to first success (1/p) and expected net cost to obtain
 * it when each attempt costs `attemptCost` and non-target outcomes return
 * `expectedConsolationValue` per attempt. Original the original implementation divided
 * ingredient prices by chance_precursor (line 142) — same idea, exact.
 */
export function gambleEconomics(
  probability: Rational,
  attemptCost: Rational,
  expectedConsolationValue: Rational = RATIONAL_ZERO,
): { expectedAttempts: Rational; expectedNetCost: Rational } {
  if (probability.numerator <= 0n) {
    throw new RangeError("gambleEconomics: probability must be positive");
  }
  const expectedAttempts = div(rational(1n), probability);
  const netPerAttempt = sub(attemptCost, expectedConsolationValue);
  return {
    expectedAttempts,
    expectedNetCost: mul(expectedAttempts, netPerAttempt),
  };
}

export interface SalvageResult extends EvResult {
  /** Kit cost charged per salvage (kit price / uses). */
  kitCostPerUse: Rational;
  /** EV minus kit cost. Compare against item acquisition cost / sell value. */
  netValue: Rational;
  /** Net value minus the item's acquisition cost, when supplied. */
  profitVsBuy: Rational | null;
}

/**
 * Salvage EV for one item with one kit. `drops` are the kit-and-rarity
 * specific average yields (DB salvage_entries). Kit cost per use is exact:
 * a 36,000c kit with 250 uses costs exactly 144c per salvage.
 */
export function salvageExpectedValue(
  drops: readonly ExpectedDrop[],
  itemValue: ItemValueFn,
  kit: { kitCost: Rational; uses: number },
  options?: { currencyValue?: CurrencyValueFn; itemCost?: Rational },
): SalvageResult {
  if (!Number.isSafeInteger(kit.uses) || kit.uses <= 0) {
    throw new RangeError(
      `salvageExpectedValue: uses must be positive: ${kit.uses}`,
    );
  }
  const ev = expectedDropValue(drops, itemValue, options?.currencyValue);
  const kitCostPerUse = div(kit.kitCost, rational(BigInt(kit.uses)));
  const netValue = sub(ev.expectedValue, kitCostPerUse);
  return {
    ...ev,
    kitCostPerUse,
    netValue,
    profitVsBuy:
      options?.itemCost === undefined ? null : sub(netValue, options.itemCost),
  };
}

export interface ContainerResult extends EvResult {
  /** EV minus container acquisition cost, when supplied. */
  profitVsBuy: Rational | null;
}

/** Container/bag opening EV (DB container_drops average counts). */
export function containerExpectedValue(
  drops: readonly ExpectedDrop[],
  itemValue: ItemValueFn,
  options?: { currencyValue?: CurrencyValueFn; containerCost?: Rational },
): ContainerResult {
  const ev = expectedDropValue(drops, itemValue, options?.currencyValue);
  return {
    ...ev,
    profitVsBuy:
      options?.containerCost === undefined
        ? null
        : sub(ev.expectedValue, options.containerCost),
  };
}
