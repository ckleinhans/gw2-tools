/**
 * Exact rational arithmetic on bigint numerator/denominator.
 *
 * GW2 money is integer copper, but expected values (salvage/forge/container
 * averages, per-unit costs of multi-output recipes, currency rates) are
 * fractions. The original carried those as floats (e.g. `price * 0.85`
 * throughout the original implementation/the original implementation), which silently loses copper at scale.
 * Core keeps every non-integer quantity as a normalized Rational and rounds
 * only at the presentation boundary (see money.ts).
 *
 * Invariants: denominator > 0, gcd(|numerator|, denominator) = 1, zero is 0/1.
 */

export interface Rational {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

export function rational(
  numerator: bigint,
  denominator: bigint = 1n,
): Rational {
  if (denominator === 0n) throw new RangeError("rational: zero denominator");
  if (numerator === 0n) return { numerator: 0n, denominator: 1n };
  let n = numerator;
  let d = denominator;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return { numerator: n / g, denominator: d / g };
}

export const RATIONAL_ZERO: Rational = { numerator: 0n, denominator: 1n };
export const RATIONAL_ONE: Rational = { numerator: 1n, denominator: 1n };

export function rationalFromInt(value: bigint | number): Rational {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(`rationalFromInt: not a safe integer: ${value}`);
    }
    return rational(BigInt(value));
  }
  return rational(value);
}

/**
 * Exact conversion of a finite decimal (number or string) to a Rational.
 * Numbers go through their shortest round-trip decimal string, so 0.9 means
 * exactly 9/10 (the value a human recorded), not the binary float expansion.
 * This is how DB `double precision` averages (salvage/container
 * average_count) and API `coins_per_gem` enter core.
 */
export function rationalFromDecimal(value: number | string): Rational {
  const text = typeof value === "number" ? String(value) : value.trim();
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match || (match[2] === "" && !match[3])) {
    throw new RangeError(`rationalFromDecimal: not a finite decimal: ${text}`);
  }
  const sign = match[1] === "-" ? -1n : 1n;
  const intPart = match[2] ?? "";
  const fracPart = match[3] ?? "";
  const digits = BigInt(intPart + fracPart || "0");
  const exponent = BigInt(match[4] ?? "0") - BigInt(fracPart.length);
  if (exponent >= 0n) return rational(sign * digits * 10n ** exponent);
  return rational(sign * digits, 10n ** -exponent);
}

export function add(a: Rational, b: Rational): Rational {
  return rational(
    a.numerator * b.denominator + b.numerator * a.denominator,
    a.denominator * b.denominator,
  );
}

export function sub(a: Rational, b: Rational): Rational {
  return rational(
    a.numerator * b.denominator - b.numerator * a.denominator,
    a.denominator * b.denominator,
  );
}

export function mul(a: Rational, b: Rational): Rational {
  return rational(a.numerator * b.numerator, a.denominator * b.denominator);
}

export function div(a: Rational, b: Rational): Rational {
  if (b.numerator === 0n)
    throw new RangeError("rational div: division by zero");
  return rational(a.numerator * b.denominator, a.denominator * b.numerator);
}

export function neg(a: Rational): Rational {
  return { numerator: -a.numerator, denominator: a.denominator };
}

export function abs(a: Rational): Rational {
  return a.numerator < 0n ? neg(a) : a;
}

/** -1, 0, or 1. Exact; no float involved. */
export function compare(a: Rational, b: Rational): number {
  const lhs = a.numerator * b.denominator;
  const rhs = b.numerator * a.denominator;
  return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
}

export function isZero(a: Rational): boolean {
  return a.numerator === 0n;
}

export function minRational(a: Rational, b: Rational): Rational {
  return compare(a, b) <= 0 ? a : b;
}

export function maxRational(a: Rational, b: Rational): Rational {
  return compare(a, b) >= 0 ? a : b;
}

/** Greatest integer <= value. */
export function floorToBigInt(a: Rational): bigint {
  const q = a.numerator / a.denominator; // truncates toward zero
  return a.numerator < 0n && a.numerator % a.denominator !== 0n ? q - 1n : q;
}

/** Smallest integer >= value. */
export function ceilToBigInt(a: Rational): bigint {
  const q = a.numerator / a.denominator;
  return a.numerator > 0n && a.numerator % a.denominator !== 0n ? q + 1n : q;
}

/**
 * Round half up (ties away from zero for positives; -1.5 -> -1, i.e. toward
 * +infinity on ties). This is core's single presentation-boundary rounding
 * policy for copper amounts; see README.
 */
export function roundHalfUpToBigInt(a: Rational): bigint {
  return floorToBigInt(add(a, rational(1n, 2n)));
}

/** Lossy; for display scores/percentages only, never for money decisions. */
export function rationalToNumber(a: Rational): number {
  return Number(a.numerator) / Number(a.denominator);
}

export function rationalToString(a: Rational): string {
  return a.denominator === 1n
    ? a.numerator.toString()
    : `${a.numerator}/${a.denominator}`;
}
