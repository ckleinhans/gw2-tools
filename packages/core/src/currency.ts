/**
 * Currency conversion: gem<->coin exchange quotes and opportunity-cost
 * valuation of account currencies (karma, laurels, spirit shards, ...).
 *
 * The GW2 API exchange rate is quantity-dependent with a spread, so quotes
 * are taken at a stated size in each direction (worker records both in
 * `exchange_rates`); core only converts with a supplied quote, it never
 * fetches. Original the original implementation stored a single gem price from the
 * coins endpoint; quoting both directions is the documented upgrade.
 *
 * Opportunity cost: a currency is worth what its best conversion yields.
 * Callers supply conversion edges (vendor/forge/container routes from the
 * DB); core finds the best copper-per-unit value, following chains
 * (currency -> item value, currency -> currency -> ...) with cycle safety.
 * This feeds UserContext.currencyValues for the solver, making the
 * spirit-shard/karma cost of forge recipes explicit instead of hidden.
 */
import {
  compare,
  div,
  floorToBigInt,
  mul,
  rational,
  rationalFromDecimal,
  sub,
  type Rational,
} from "./rational.js";
import type { CurrencyId } from "./types.js";

/** One API exchange quote: copper per gem at the quoted quantity. */
export interface GemQuote {
  coinsPerGem: Rational;
  /** Quantity the quote was taken at (gems or coins, per direction). */
  quotedQuantity?: number;
}

export function gemQuoteFromApi(
  coinsPerGem: number,
  quotedQuantity?: number,
): GemQuote {
  if (!Number.isFinite(coinsPerGem) || coinsPerGem <= 0) {
    throw new RangeError(
      `gemQuoteFromApi: invalid coins_per_gem ${coinsPerGem}`,
    );
  }
  return {
    coinsPerGem: rationalFromDecimal(coinsPerGem),
    ...(quotedQuantity !== undefined ? { quotedQuantity } : {}),
  };
}

/** Exact copper received for selling `gems` at this quote (before flooring). */
export function gemsToCoinsExact(gems: number, quote: GemQuote): Rational {
  return mul(quote.coinsPerGem, rational(BigInt(gems)));
}

/** Whole copper received; the game pays integer copper. */
export function gemsToCoins(gems: number, quote: GemQuote): bigint {
  return floorToBigInt(gemsToCoinsExact(gems, quote));
}

/** Whole gems received for `coins` copper at this quote (floored). */
export function coinsToGems(coins: bigint, quote: GemQuote): bigint {
  if (coins < 0n) throw new RangeError("coinsToGems: negative coins");
  return floorToBigInt(div(rational(coins), quote.coinsPerGem));
}

/**
 * Round-trip spread between the two directional quotes, as an exact
 * fraction of the buy-side rate: (coins->gems rate - gems->coins rate) /
 * coins->gems rate. Positive means the exchange keeps a cut both ways.
 */
export function gemExchangeSpread(
  gemsToCoinsQuote: GemQuote,
  coinsToGemsQuote: GemQuote,
): Rational {
  const sell = gemsToCoinsQuote.coinsPerGem;
  const buy = coinsToGemsQuote.coinsPerGem;
  return div(sub(buy, sell), buy);
}

/**
 * One conversion route: spend `inputAmount` of `from`, receive either a
 * copper value directly (items already valued by caller, e.g. via solver
 * sellValue) or an amount of another currency.
 */
export type ConversionEdge =
  | {
      from: CurrencyId;
      inputAmount: Rational;
      outputValueCopper: Rational;
      label?: string;
    }
  | {
      from: CurrencyId;
      inputAmount: Rational;
      outputCurrency: CurrencyId;
      outputAmount: Rational;
      label?: string;
    };

export interface CurrencyValuation {
  currencyId: CurrencyId;
  /** Best exact copper value per unit; null when no route prices it. */
  copperPerUnit: Rational | null;
  /** Label of the winning edge, when it has one. */
  via?: string;
}

/**
 * Best copper-per-unit value for every currency reachable from the edge
 * set. Chained conversions resolve recursively; a cycle with no copper
 * exit prices nothing (null), and a value-creating cycle cannot inflate
 * results because each currency is priced once from its best acyclic
 * route (memoized DFS with a visiting set).
 */
export function valueCurrencies(
  edges: readonly ConversionEdge[],
): Map<CurrencyId, CurrencyValuation> {
  const byFrom = new Map<CurrencyId, ConversionEdge[]>();
  const currencies = new Set<CurrencyId>();
  for (const edge of edges) {
    const list = byFrom.get(edge.from) ?? [];
    list.push(edge);
    byFrom.set(edge.from, list);
    currencies.add(edge.from);
    if ("outputCurrency" in edge) currencies.add(edge.outputCurrency);
  }

  const memo = new Map<CurrencyId, CurrencyValuation>();

  function value(
    currencyId: CurrencyId,
    visiting: ReadonlySet<CurrencyId>,
  ): CurrencyValuation {
    const cached = memo.get(currencyId);
    if (cached) return cached;
    if (visiting.has(currencyId)) {
      return { currencyId, copperPerUnit: null };
    }
    const next = new Set(visiting).add(currencyId);
    let best: CurrencyValuation = { currencyId, copperPerUnit: null };
    let tainted = false;
    for (const edge of byFrom.get(currencyId) ?? []) {
      if (edge.inputAmount.numerator <= 0n) {
        throw new RangeError(
          `conversion edge from ${currencyId}: inputAmount must be positive`,
        );
      }
      let perUnit: Rational | null;
      if ("outputValueCopper" in edge) {
        perUnit = div(edge.outputValueCopper, edge.inputAmount);
      } else {
        if (next.has(edge.outputCurrency)) tainted = true;
        const downstream = value(edge.outputCurrency, next);
        perUnit =
          downstream.copperPerUnit === null
            ? null
            : div(
                mul(downstream.copperPerUnit, edge.outputAmount),
                edge.inputAmount,
              );
      }
      if (
        perUnit !== null &&
        (best.copperPerUnit === null ||
          compare(perUnit, best.copperPerUnit) > 0)
      ) {
        best = {
          currencyId,
          copperPerUnit: perUnit,
          ...(edge.label ? { via: edge.label } : {}),
        };
      }
    }
    if (!tainted) memo.set(currencyId, best);
    return best;
  }

  const out = new Map<CurrencyId, CurrencyValuation>();
  for (const currencyId of currencies)
    out.set(currencyId, value(currencyId, new Set()));
  return out;
}

/**
 * Build the solver's currencyValues map from conversion edges, dropping
 * unpriced currencies (solver then treats them per unpricedCurrency).
 */
export function currencyValuesFromEdges(
  edges: readonly ConversionEdge[],
): Map<CurrencyId, Rational> {
  const out = new Map<CurrencyId, Rational>();
  for (const [id, valuation] of valueCurrencies(edges)) {
    if (valuation.copperPerUnit !== null) out.set(id, valuation.copperPerUnit);
  }
  return out;
}
