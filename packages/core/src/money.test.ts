import { describe, expect, it } from "vitest";
import {
  exchangeFee,
  formatCopper,
  formatDecimal,
  formatRationalCopper,
  listingFee,
  netProceeds,
  netProceedsExact,
  priceForNetProceeds,
  splitCopper,
} from "./money.js";
import {
  add,
  compare,
  div,
  mul,
  rational,
  rationalFromDecimal,
  roundHalfUpToBigInt,
  sub,
} from "./rational.js";

describe("rational arithmetic", () => {
  it("normalizes sign and gcd", () => {
    expect(rational(6n, -8n)).toEqual({ numerator: -3n, denominator: 4n });
    expect(rational(0n, 99n)).toEqual({ numerator: 0n, denominator: 1n });
  });

  it("adds/multiplies/divides exactly", () => {
    // Hand-computed: 1/3 + 1/6 = 1/2; (2/3)*(9/4) = 3/2; (3/2)/(3/4) = 2.
    expect(add(rational(1n, 3n), rational(1n, 6n))).toEqual(rational(1n, 2n));
    expect(mul(rational(2n, 3n), rational(9n, 4n))).toEqual(rational(3n, 2n));
    expect(div(rational(3n, 2n), rational(3n, 4n))).toEqual(rational(2n));
    expect(sub(rational(1n, 2n), rational(3n, 2n))).toEqual(rational(-1n));
  });

  it("converts decimals exactly as written, not as binary floats", () => {
    expect(rationalFromDecimal(0.9)).toEqual(rational(9n, 10n));
    expect(rationalFromDecimal("1.25")).toEqual(rational(5n, 4n));
    expect(rationalFromDecimal(300)).toEqual(rational(300n));
    expect(rationalFromDecimal("2.5e-3")).toEqual(rational(1n, 400n));
    expect(() => rationalFromDecimal(Number.NaN)).toThrow(RangeError);
    expect(() => rationalFromDecimal("abc")).toThrow(RangeError);
  });

  it("rounds half up at the presentation boundary", () => {
    expect(roundHalfUpToBigInt(rational(5n, 2n))).toBe(3n);
    expect(roundHalfUpToBigInt(rational(3n, 2n))).toBe(2n);
    expect(roundHalfUpToBigInt(rational(-3n, 2n))).toBe(-1n);
    expect(roundHalfUpToBigInt(rational(1n, 3n))).toBe(0n);
  });

  it("compares without floats", () => {
    expect(compare(rational(1n, 3n), rational(333n, 1000n))).toBe(1);
    expect(compare(rational(2n, 4n), rational(1n, 2n))).toBe(0);
  });
});

describe("copper formatting (original hundreds_format, the original implementation)", () => {
  it("splits gold/silver/copper", () => {
    expect(splitCopper(10203n)).toEqual({
      negative: false,
      gold: 1n,
      silver: 2n,
      copper: 3n,
    });
    expect(splitCopper(-500n).negative).toBe(true);
  });

  it("zero-pads lower units when a higher unit shows", () => {
    expect(formatCopper(10203n)).toBe("1g 02s 03c");
    expect(formatCopper(10000n)).toBe("1g 00s 00c");
    expect(formatCopper(500n)).toBe("5s 00c");
    expect(formatCopper(7n)).toBe("7c");
    expect(formatCopper(0n)).toBe("0c");
    expect(formatCopper(-12345n)).toBe("-1g 23s 45c");
    expect(formatCopper(123456789n)).toBe("12345g 67s 89c");
  });

  it("rounds rational copper once, half up", () => {
    expect(formatRationalCopper(rational(10001n, 2n))).toBe("50s 01c"); // 5000.5 -> 5001
  });

  it("formats decimals with significant digits", () => {
    expect(formatDecimal(0)).toBe("0");
    expect(formatDecimal(1234.5)).toBe("1,235");
    expect(formatDecimal(0.125)).toBe("0.13");
    expect(formatDecimal(12.34)).toBe("12");
  });
});

describe("TP fees: 5% listing + 10% exchange, each rounded up", () => {
  it("hand-computed fixtures", () => {
    // 100c: listing 5, exchange 10, net 85 (original *0.85 agrees here).
    expect(listingFee(100n)).toBe(5n);
    expect(exchangeFee(100n)).toBe(10n);
    expect(netProceeds(100n)).toBe(85n);
    // 101c: listing ceil(5.05)=6, exchange ceil(10.1)=11, net 84.
    // Original float 101*0.85 = 85.85 overstates by ~2c; documented divergence.
    expect(listingFee(101n)).toBe(6n);
    expect(exchangeFee(101n)).toBe(11n);
    expect(netProceeds(101n)).toBe(84n);
    // 1g = 10000c: 500 + 1000, net 8500.
    expect(netProceeds(10000n)).toBe(8500n);
    // Minimum 1c each on tiny prices; zero/negative price has no fees.
    expect(listingFee(1n)).toBe(1n);
    expect(exchangeFee(1n)).toBe(1n);
    expect(netProceeds(0n)).toBe(0n);
    expect(listingFee(0n)).toBe(0n);
  });

  it("exact EV proceeds are 85/100", () => {
    expect(netProceedsExact(101n)).toEqual(rational(1717n, 20n)); // 85.85
  });

  it("priceForNetProceeds inverts netProceeds", () => {
    expect(priceForNetProceeds(85n)).toBe(100n);
    expect(priceForNetProceeds(84n)).toBe(99n); // 99 - 5 - 10 = 84
    expect(priceForNetProceeds(0n)).toBe(0n);
    for (const target of [1n, 50n, 999n, 123456n]) {
      const price = priceForNetProceeds(target);
      expect(netProceeds(price)).toBeGreaterThanOrEqual(target);
      expect(netProceeds(price - 1n)).toBeLessThan(target);
    }
  });

  it("invariant: fees are monotone and net never exceeds price", () => {
    let prev = -1n;
    for (let price = 0n; price <= 5000n; price += 37n) {
      expect(netProceeds(price)).toBeLessThanOrEqual(price);
      expect(netProceeds(price)).toBeGreaterThanOrEqual(prev);
      prev = netProceeds(price);
    }
  });
});
