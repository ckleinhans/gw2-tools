/**
 * Spread/flip, delta (price movement), craft-profit, and ranking math.
 *
 * Original: the original implementation (profit = price_to_sell*0.85 - price_to_buy, with
 * velocity-scaled per-day figures and relist counts at line 130) and
 * the original implementation (absolute/percent/combo movement vs historical averages).
 * Fees here are exact integer fees (money.ts), ratios are exact Rationals,
 * and zero/absent quotes yield null instead of the original division-by-zero
 * or silently wrong ordering.
 */
import { listingFee, netProceeds, type Copper } from "./money.js";
import {
  add,
  compare,
  div,
  floorToBigInt,
  mul,
  rational,
  rationalFromDecimal,
  sub,
  type Rational,
} from "./rational.js";
import { priceToBuy, priceToSell, sellValue } from "./solver.js";
import type { ItemId, PriceQuote, SellMode } from "./types.js";

export interface SpreadResult {
  /** Buy-order cost (highest buy + 1c). */
  buyCost: Copper;
  /** List price (lowest sell - 1c). */
  listPrice: Copper;
  /** Net proceeds of a completed sale at listPrice, after both fees. */
  netProceeds: Copper;
  /** netProceeds - buyCost; can be negative. */
  profit: Copper;
  /** profit / buyCost as an exact fraction (0.1 = 10%). */
  roi: Rational;
  /** Listing fee alone; relisting costs this each time. */
  relistFee: Copper;
  /** Whole relists the profit can absorb (original the original implementation). */
  relistsAffordable: bigint;
  /** profit * velocity / 2 when velocity supplied (original per-day model:
   *  half the velocity is buy-side, half sell-side). Exact Rational. */
  profitPerDay: Rational | null;
}

/**
 * Flip economics for one item: buy via buy order, relist undercutting.
 * Null when either side of the book is absent (original excluded items with
 * no sell listings, the original implementation).
 */
export function spread(
  quote: PriceQuote | undefined,
  velocityPerDay?: number,
): SpreadResult | null {
  const buyCost = priceToBuy(quote, "buy-order");
  const listPrice = priceToSell(quote);
  if (buyCost === null || listPrice === null) return null;
  const proceeds = netProceeds(listPrice);
  const profit = proceeds - buyCost;
  const fee = listingFee(listPrice);
  return {
    buyCost,
    listPrice,
    netProceeds: proceeds,
    profit,
    roi: div(rational(profit), rational(buyCost)),
    relistFee: fee,
    relistsAffordable: fee > 0n && profit > 0n ? profit / fee : 0n,
    profitPerDay:
      velocityPerDay === undefined
        ? null
        : div(
            mul(rational(profit), rationalFromDecimal(velocityPerDay)),
            rational(2n),
          ),
  };
}

export interface DeltaResult {
  /** current - historical, copper. */
  absolute: Copper;
  /** (current - historical) / historical; null when historical is 0. */
  percent: Rational | null;
  /**
   * Original combo score (the original implementation): 100*sign*sqrt(|ratio-1|) plus
   * sign*sqrt(|absolute|)/10, blending percent and absolute movement.
   * A display ranking score, hence a sanctioned float.
   */
  combo: number;
}

/** Price movement vs a historical reference price. */
export function delta(current: Copper, historical: Copper): DeltaResult {
  const absolute = current - historical;
  const percent =
    historical === 0n ? null : div(rational(absolute), rational(historical));
  const sign = absolute > 0n ? 1 : absolute < 0n ? -1 : 0;
  const ratioTerm =
    historical === 0n
      ? 0
      : 100 * sign * Math.sqrt(Math.abs(Number(absolute) / Number(historical)));
  const absTerm = (sign * Math.sqrt(Math.abs(Number(absolute)))) / 10;
  return { absolute, percent, combo: ratioTerm + absTerm };
}

export interface CraftProfit {
  /** Exact per-unit acquisition/craft cost supplied by caller. */
  cost: Rational;
  /** Exact per-unit value under the sell mode; null when unpriced. */
  value: Rational | null;
  /** value - cost; null when unpriced. */
  profit: Rational | null;
  /** profit / cost; null when unpriced or cost is zero. */
  roi: Rational | null;
}

/**
 * Profit of crafting/acquiring at `cost` and disposing under `sellMode`
 * ("list"/"instant-sell" net of fees, "use" at replacement cost) — the
 * original profit-if-sold vs profit-if-used pair (the original implementation).
 */
export function craftProfit(
  cost: Rational,
  quote: PriceQuote | undefined,
  sellMode: SellMode,
): CraftProfit {
  const value = sellValue(quote, sellMode);
  if (value === null) return { cost, value: null, profit: null, roi: null };
  const profit = sub(value, cost);
  return {
    cost,
    value,
    profit,
    roi: cost.numerator === 0n ? null : div(profit, cost),
  };
}

export interface RankedEntry<T> {
  itemId: ItemId;
  metric: Rational;
  payload: T;
}

/**
 * Deterministic top-N ranking by exact metric (front-page categories,
 * spread/delta tables): metric descending, ties by itemId ascending so
 * materialized rankings are stable across runs. Entries with null metric
 * are dropped (unpriced items never rank).
 */
export function rankByMetric<T>(
  entries: readonly { itemId: ItemId; metric: Rational | null; payload: T }[],
  limit: number,
): RankedEntry<T>[] {
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError(
      `rankByMetric: limit must be a non-negative integer: ${limit}`,
    );
  }
  return entries
    .filter((e): e is RankedEntry<T> => e.metric !== null)
    .sort((a, b) => {
      const byMetric = compare(b.metric, a.metric);
      return byMetric !== 0 ? byMetric : a.itemId - b.itemId;
    })
    .slice(0, limit);
}

/** Sum of exact rationals; small helper for ranking/aggregation callers. */
export function sumRationals(values: readonly Rational[]): Rational {
  return values.reduce(add, rational(0n));
}

/** Whole copper floor of a rational amount (e.g. conservative display). */
export function floorCopper(value: Rational): Copper {
  return floorToBigInt(value);
}
