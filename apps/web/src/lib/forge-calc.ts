import {
  copperToNumber,
  forgeExpectedValue,
  gambleEconomics,
  mul,
  rational,
  rationalFromDecimal,
  rationalFromInt,
  roundCopper,
  sub,
} from "@gw2-tools/core";

/**
 * Precursor gamble math for the forge calculator.
 *
 * Chance-outcome forge tables have no schema representation, so this
 * uses published player-research rates (clearly labeled estimates,
 * adjustable in the UI) with core `forgeExpectedValue` /
 * `gambleEconomics` doing the exact arithmetic:
 *
 * - Four exotic weapons of the same type (average level 75+):
 *   precursor probability estimated at 0.83% (~1 in 120 forges) by
 *   player research summarized on the Guild Wars 2 Wiki
 *   "Precursor weapon" page.
 * - An older community estimate was 0.72% (~1 in 139); kept as a
 *   sensitivity preset, not presented as current truth.
 * - Rare inputs first need the ~20% rarity upgrade (Wiki "Mystic
 *   Forge" page); the rare preset models the precursor chance as
 *   20% x 0.83% and is labeled as that modeling assumption.
 *
 * Consolation value is what a non-precursor outcome is worth to you
 * (sell/salvage/re-forge value of the returned exotic) — the single
 * most sensitive assumption after the probability itself.
 */

export interface PrecursorPreset {
  id: string;
  label: string;
  /** Probability as a fraction (0.0083 = 0.83%). */
  probability: number;
  source: string;
}

export const PRECURSOR_PRESETS: readonly PrecursorPreset[] = [
  {
    id: "wiki-exotic",
    label: "Exotics, wiki research (0.83%)",
    probability: 0.0083,
    source:
      "Guild Wars 2 Wiki, Precursor weapon: player research estimates " +
      "0.83% (~1 in 120) for four exotic weapons of the same type.",
  },
  {
    id: "older",
    label: "Exotics, older estimate (0.72%)",
    probability: 0.00720824084,
    source:
      "Older community precursor estimate (~1 in 139), from " +
      "community results published at the time. Kept for sensitivity.",
  },
  {
    id: "rare",
    label: "Rares via upgrade (0.166%)",
    probability: 0.2 * 0.0083,
    source:
      "Model: ~20% rarity upgrade chance (Guild Wars 2 Wiki, Mystic " +
      "Forge) times the 0.83% exotic precursor estimate. An assumption, " +
      "not a measured rare-input rate.",
  },
];

/** Sensitivity probabilities shown under the calculator. */
export const SENSITIVITY_PROBABILITIES = [0.005, 0.0072, 0.0083, 0.01, 0.012];

export interface PrecursorInputs {
  /** Cost of one input weapon, copper. Four are consumed per attempt. */
  inputPriceCopper: number;
  /** Value of the precursor if it drops, copper. */
  precursorValueCopper: number;
  /** Value of a non-precursor outcome, copper. */
  consolationValueCopper: number;
  /** Precursor probability per attempt, fraction in (0, 1). */
  probability: number;
  /** Attempts for the at-least-one probability. */
  attempts: number;
}

export interface PrecursorResult {
  attemptCostCopper: number;
  /** Expected gross value returned per attempt. */
  expectedValueCopper: number;
  /** Expected profit per attempt (usually negative). */
  expectedProfitCopper: number;
  expectedAttempts: number;
  medianAttempts: number;
  /** Expected net cost to obtain one precursor. */
  expectedNetCostCopper: number;
  /** precursorValue - expectedNetCost (positive favors gambling). */
  expectedSavingCopper: number;
  /** Probability of at least one precursor in `attempts` attempts. */
  chanceAtLeastOne: number;
}

const PRECURSOR_ID = 1;
const CONSOLATION_ID = 2;

export function precursorGamble(inputs: PrecursorInputs): PrecursorResult {
  const probability = Math.min(Math.max(inputs.probability, 1e-9), 0.999999);
  const p = rationalFromDecimal(String(probability));
  const attemptCost = rationalFromInt(Math.round(inputs.inputPriceCopper) * 4);
  const values = new Map([
    [PRECURSOR_ID, rationalFromInt(Math.round(inputs.precursorValueCopper))],
    [
      CONSOLATION_ID,
      rationalFromInt(Math.round(inputs.consolationValueCopper)),
    ],
  ]);
  const ev = forgeExpectedValue(
    [
      {
        probability: p,
        outputs: [{ itemId: PRECURSOR_ID, count: 1 }],
        label: "precursor",
      },
      {
        probability: sub(rational(1n), p),
        outputs: [{ itemId: CONSOLATION_ID, count: 1 }],
        label: "consolation",
      },
    ],
    (itemId) => values.get(itemId) ?? null,
    attemptCost,
  );
  const consolationPerAttempt = mul(
    sub(rational(1n), p),
    rationalFromInt(Math.round(inputs.consolationValueCopper)),
  );
  const economics = gambleEconomics(p, attemptCost, consolationPerAttempt);
  const attempts = Math.max(1, Math.floor(inputs.attempts));
  const toCopper = (value: Parameters<typeof roundCopper>[0]) =>
    copperToNumber(roundCopper(value));
  return {
    attemptCostCopper: toCopper(attemptCost),
    expectedValueCopper: toCopper(ev.expectedValue),
    expectedProfitCopper: toCopper(ev.profit ?? rational(0n)),
    expectedAttempts: 1 / probability,
    medianAttempts: Math.ceil(Math.log(0.5) / Math.log(1 - probability)),
    expectedNetCostCopper: toCopper(economics.expectedNetCost),
    expectedSavingCopper:
      Math.round(inputs.precursorValueCopper) -
      toCopper(economics.expectedNetCost),
    chanceAtLeastOne: 1 - Math.pow(1 - probability, attempts),
  };
}
