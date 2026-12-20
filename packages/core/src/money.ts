/**
 * Integer copper money, Trading Post fees, and display formatting.
 *
 * 1 gold = 100 silver = 10_000 copper. Copper amounts are bigint so solver
 * totals cannot overflow (the DB layer stores bigint copper in `number`
 * mode; convert at that boundary with copperFromNumber/copperToNumber).
 *
 * Rounding policy (documented divergence from original float math):
 * - Exact values stay Rational internally; nothing rounds mid-calculation.
 * - TP fees are charged by the game as two separate integer-copper amounts:
 *   a 5% listing fee when listing and a 10% exchange fee when the sale
 *   completes. Each is rounded UP to the next copper (minimum 1c on a
 *   positive price). Original original approximated the pair as `price * 0.85`
 *   float (the original implementation the original implementation the original implementation), which can
 *   overstate proceeds by up to ~2c per sale. `netProceeds` is the exact
 *   integer result; `netProceedsExact` (85/100 of price) exists for EV
 *   comparisons where fractional copper is meaningful in aggregate.
 * - Presenting a Rational copper amount rounds half up, once, at the end.
 */
import { rational, roundHalfUpToBigInt, type Rational } from "./rational.js";

/** Integer copper. */
export type Copper = bigint;

export const COPPER_PER_SILVER = 100n;
export const COPPER_PER_GOLD = 10_000n;

export function copperFromNumber(value: number): Copper {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`copperFromNumber: not a safe integer: ${value}`);
  }
  return BigInt(value);
}

/** For DB/JSON boundaries. Throws rather than silently losing precision. */
export function copperToNumber(value: Copper): number {
  if (
    value > BigInt(Number.MAX_SAFE_INTEGER) ||
    value < BigInt(Number.MIN_SAFE_INTEGER)
  ) {
    throw new RangeError(
      `copperToNumber: exceeds safe integer range: ${value}`,
    );
  }
  return Number(value);
}

export function copperToRational(value: Copper): Rational {
  return rational(value);
}

/** Presentation boundary: Rational copper -> integer copper, half up. */
export function roundCopper(value: Rational): Copper {
  return roundHalfUpToBigInt(value);
}

export interface CopperParts {
  negative: boolean;
  gold: bigint;
  silver: bigint;
  copper: bigint;
}

export function splitCopper(value: Copper): CopperParts {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  return {
    negative,
    gold: abs / COPPER_PER_GOLD,
    silver: (abs % COPPER_PER_GOLD) / COPPER_PER_SILVER,
    copper: abs % COPPER_PER_SILVER,
  };
}

/**
 * Original `hundreds_format` (the original implementation) as plain text: higher units
 * appear only when non-zero, and lower units zero-pad to two digits when a
 * higher unit is shown ("1g 02s 03c", "5s 00c", "7c", "0c").
 */
export function formatCopper(value: Copper): string {
  const { negative, gold, silver, copper } = splitCopper(value);
  const pad = (n: bigint, needed: boolean) =>
    needed && n < 10n ? `0${n}` : `${n}`;
  let text = "";
  if (gold > 0n) text += `${gold}g `;
  if (gold > 0n || silver > 0n) text += `${pad(silver, gold > 0n)}s `;
  text += `${pad(copper, gold > 0n || silver > 0n)}c`;
  return negative ? `-${text}` : text;
}

/** Format an exact Rational copper amount, rounding half up once. */
export function formatRationalCopper(value: Rational): string {
  return formatCopper(roundCopper(value));
}

/**
 * Significant-digit decimal formatting, successor to original
 * `decimal_format` (the original implementation): 1234.5 -> "1,235" at 2 digits is
 * wrong for counts, so this keeps `significantDigits` significant figures
 * for the fractional part only when the value is small. Display only.
 */
export function formatDecimal(value: number, significantDigits = 2): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return "0";
  const magnitude = Math.floor(Math.log10(Math.abs(value)));
  const decimals = Math.max(0, significantDigits - 1 - magnitude);
  const fixed = value.toFixed(Math.min(decimals, 10));
  const [intPart, fracPart] = fixed.split(".");
  const grouped = Number(intPart).toLocaleString("en-US");
  const frac = fracPart?.replace(/0+$/, "");
  return frac ? `${grouped}.${frac}` : grouped;
}

// --- Trading Post fees -------------------------------------------------------

/** 5% listing fee, rounded up, minimum 1c on a positive price. */
export function listingFee(price: Copper): Copper {
  if (price <= 0n) return 0n;
  const fee = (price * 5n + 99n) / 100n;
  return fee < 1n ? 1n : fee;
}

/** 10% exchange fee, rounded up, minimum 1c on a positive price. */
export function exchangeFee(price: Copper): Copper {
  if (price <= 0n) return 0n;
  const fee = (price * 10n + 99n) / 100n;
  return fee < 1n ? 1n : fee;
}

export function totalTpFees(price: Copper): Copper {
  return listingFee(price) + exchangeFee(price);
}

/** Exact integer copper received from a completed sale at `price`. */
export function netProceeds(price: Copper): Copper {
  if (price <= 0n) return 0n;
  return price - totalTpFees(price);
}

/** 85/100 of price as an exact Rational, for aggregate EV math. */
export function netProceedsExact(price: Copper): Rational {
  return rational(price * 85n, 100n);
}

/**
 * Smallest listing price whose net proceeds reach `targetNet` (e.g. to
 * break even on a craft). See implementation note on fee-rounding dips.
 */
export function priceForNetProceeds(targetNet: Copper): Copper {
  if (targetNet <= 0n) return 0n;
  // netProceeds is not monotone (fee rounding: 100c nets 85, 101c nets 84),
  // so no binary search. Fees are at least 15%, hence net <= 85/100 * price
  // and price >= ceil(100 * target / 85); scan up from that bound. The
  // rounding dips are at most a few copper, so the scan is short.
  let price = (targetNet * 100n + 84n) / 85n;
  while (netProceeds(price) < targetNet) price += 1n;
  return price;
}
