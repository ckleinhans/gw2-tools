import {
  COIN_CURRENCY,
  add,
  compare,
  copperToNumber,
  createSolver,
  currencyValuesFromEdges,
  maxRational,
  mul,
  priceToBuy,
  rational,
  rationalFromDecimal,
  rationalFromInt,
  rationalToString,
  roundCopper,
  sellValue,
  sub,
  valueCurrencies,
  type BreakdownNode,
  type ConversionEdge,
  type CurrencyValuation,
  type Rational,
  type Solver,
  type UnitCostResult,
} from "@gw2-tools/core";

import { sample } from "../context.js";
import type { CatalogSnapshot, ParsedExchangeRecipe } from "./catalog.js";

/**
 * Materialization: turn a catalog snapshot into rows for
 * `computed_costs` and `front_page_rankings`.
 *
 * Full recompute, every run. A price change ripples transitively
 * through recipe trees and currency opportunity costs are global, so
 * incremental invalidation would need a dependency graph whose
 * correctness is harder to prove than the recompute is expensive:
 * the solver is memoized, the catalog is tens of thousands of items,
 * and the cadence is one price cycle (~10 minutes). Revisit only if
 * measured compute duration (job_runs started/finished) approaches
 * the cadence.
 *
 * Breakdowns are SHALLOW: the winning method, its direct ingredients
 * (each with method/cost), every evaluated alternative, and exact
 * rational amounts. Serializing full solver trees per item expands
 * quadratically on deep chains; the web tier expands one level at a
 * time by joining the ingredient's own `computed_costs` row.
 */

export interface ComputedCostRow {
  itemId: number;
  recipeId: number | null;
  method: string;
  costToCraft: number | null;
  directBuy: number | null;
  sellValue: number | null;
  profit: number | null;
  breakdown: Record<string, unknown>;
  computedAt: Date;
}

export interface RankingRow {
  category: string;
  rank: number;
  itemId: number;
  metric: number;
  computedAt: Date;
}

export interface PreparedCompute {
  snapshot: CatalogSnapshot;
  computedAt: Date;
  /** Opportunity cost per currency unit, exact copper. */
  currencyValues: ReadonlyMap<string, Rational>;
  currencyValuations: ReadonlyMap<string, CurrencyValuation>;
  unpricedCurrencies: readonly string[];
  solver: Solver;
  /** Final solver result for every item in the catalog. */
  results: ReadonlyMap<number, UnitCostResult>;
  provisionalReasons: readonly string[];
  /** Diagnostics about currency-edge derivation, for job_runs. */
  currencyEdgeStats: {
    vendorEdges: number;
    exchangeEdges: number;
    skipped: { reason: string; count: number }[];
  };
}

const HOUR_MS = 60 * 60 * 1_000;

/** Exact rational as JSON-safe strings (never a float). */
export function rationalJson(value: Rational): {
  numerator: string;
  denominator: string;
} {
  return {
    numerator: value.numerator.toString(),
    denominator: value.denominator.toString(),
  };
}

function roundedCopper(value: Rational | null): number | null {
  return value === null ? null : copperToNumber(roundCopper(value));
}

/**
 * Why results are provisional (cold start / stale inputs). Provisional
 * results are still written — an empty or partial materialization with
 * an honest label beats no data — but the web tier must show the
 * label, and alerting can key off it.
 */
function provisionalReasons(snapshot: CatalogSnapshot): string[] {
  const reasons: string[] = [];
  if (snapshot.itemIds.length === 0) reasons.push("empty-catalog");
  if (snapshot.priceRange === null) {
    reasons.push("no-prices");
  } else if (
    snapshot.snapshotAt.getTime() - snapshot.priceRange.newest.getTime() >
    30 * 60 * 1_000
  ) {
    // A healthy sweep touches some prices every minute; the newest
    // price being >30m old means ingestion has stalled.
    reasons.push("prices-stale");
  }
  if (snapshot.pricesLastFullCycleAt === null) {
    reasons.push("price-cycle-incomplete");
  }
  const gemQuote = snapshot.exchangeQuotes.get("gems_to_gold");
  if (!gemQuote) {
    reasons.push("exchange-missing");
  } else if (
    snapshot.snapshotAt.getTime() - gemQuote.recordedAt.getTime() >
    2 * HOUR_MS
  ) {
    reasons.push("exchange-stale");
  }
  return reasons;
}

/**
 * Value of converting into an item, for currency-edge derivation: the
 * best of selling it (list price net of TP fees), using it (cheapest
 * acquisition cost from the pre-valuation solver), or vendoring it.
 * The pre-valuation solver knows only coin/gem values, so an item
 * obtainable only by spending the currency being valued cannot
 * inflate its own edge through the vendor branch.
 */
function conversionItemValue(
  snapshot: CatalogSnapshot,
  initialSolver: Solver,
  itemId: number,
): Rational | null {
  const candidates: Rational[] = [];
  const sold = sellValue(snapshot.catalog.prices.get(itemId), "list");
  if (sold !== null) candidates.push(sold);
  const acquired = initialSolver.unitCost(itemId).unitCost;
  if (acquired !== null) candidates.push(acquired);
  const vendorValue = snapshot.items.get(itemId)?.vendorValue ?? 0;
  if (vendorValue > 0) candidates.push(rationalFromInt(vendorValue));
  if (candidates.length === 0) return null;
  return candidates.reduce((best, value) => maxRational(best, value));
}

interface EdgeDerivation {
  edges: ConversionEdge[];
  vendorEdges: number;
  exchangeEdges: number;
  skipped: Map<string, number>;
}

function deriveCurrencyEdges(
  snapshot: CatalogSnapshot,
  initialSolver: Solver,
  knownValues: ReadonlyMap<string, Rational>,
): EdgeDerivation {
  const edges: ConversionEdge[] = [];
  const skipped = new Map<string, number>();
  const skip = (reason: string) =>
    skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
  let vendorEdges = 0;
  let exchangeEdges = 0;

  // Vendor offers: spend currency, receive items. The best such route
  // is the currency's opportunity cost (no liquidity/daily-cap data
  // exists in the schema, so this is a best-route value, documented
  // in README.md).
  for (const { id, offer } of snapshot.vendorOfferRows) {
    if (offer.currencyId === COIN_CURRENCY) continue;
    if (offer.costAmount === 0) {
      skip("vendor-zero-cost");
      continue;
    }
    const itemValue = conversionItemValue(
      snapshot,
      initialSolver,
      offer.itemId,
    );
    if (itemValue === null) {
      skip("vendor-output-unpriced");
      continue;
    }
    edges.push({
      from: offer.currencyId,
      inputAmount: rationalFromInt(offer.costAmount),
      outputValueCopper: mul(itemValue, rationalFromInt(offer.quantity)),
      label:
        `vendor_offer:${id}` +
        (offer.vendorName ? ` (${offer.vendorName})` : ""),
    });
    vendorEdges++;
  }

  // Exchange recipes: attribute the net output value to the single
  // not-yet-valued currency input, after paying for item/known-
  // currency inputs at acquisition cost. Recipes with zero or
  // multiple unvalued currency inputs cannot be attributed to one
  // currency and are skipped (counted), never guessed.
  for (const recipe of snapshot.exchangeRecipes) {
    const edge = exchangeRecipeEdge(
      snapshot,
      initialSolver,
      knownValues,
      recipe,
      skip,
    );
    if (edge) {
      edges.push(edge);
      exchangeEdges++;
    }
  }

  return { edges, vendorEdges, exchangeEdges, skipped };
}

function exchangeRecipeEdge(
  snapshot: CatalogSnapshot,
  initialSolver: Solver,
  knownValues: ReadonlyMap<string, Rational>,
  recipe: ParsedExchangeRecipe,
  skip: (reason: string) => void,
): ConversionEdge | null {
  const unvaluedInputs = new Map<string, Rational>();
  let otherInputCost = rational(0n);
  for (const input of recipe.inputs) {
    if (input.kind === "item") {
      const unitCost = initialSolver.unitCost(input.itemId).unitCost;
      if (unitCost === null) {
        skip("exchange-input-unpriced");
        return null;
      }
      otherInputCost = add(otherInputCost, mul(unitCost, input.amount));
    } else {
      const known = knownValues.get(input.currencyId);
      if (known) {
        otherInputCost = add(otherInputCost, mul(known, input.amount));
      } else {
        unvaluedInputs.set(
          input.currencyId,
          add(
            unvaluedInputs.get(input.currencyId) ?? rational(0n),
            input.amount,
          ),
        );
      }
    }
  }
  if (unvaluedInputs.size !== 1) {
    skip(
      unvaluedInputs.size === 0
        ? "exchange-no-unvalued-input"
        : "exchange-multiple-unvalued-inputs",
    );
    return null;
  }
  const [from, inputAmount] = [...unvaluedInputs.entries()][0] as [
    string,
    Rational,
  ];
  const label = `exchange_recipe:${recipe.id} (${recipe.name})`;

  const currencyOutputs = recipe.outputs.filter(
    (output) => output.kind === "currency",
  );
  if (currencyOutputs.length > 0) {
    // Currency-to-currency chain (core resolves it recursively).
    // Mixed item+currency outputs, or side inputs that would need
    // subtracting in copper, cannot be expressed as one edge.
    if (recipe.outputs.length !== 1 || otherInputCost.numerator !== 0n) {
      skip("exchange-mixed-outputs");
      return null;
    }
    const output = currencyOutputs[0] as {
      kind: "currency";
      currencyId: string;
      amount: Rational;
    };
    if (output.currencyId === from) {
      skip("exchange-self-loop");
      return null;
    }
    return {
      from,
      inputAmount,
      outputCurrency: output.currencyId,
      outputAmount: output.amount,
      label,
    };
  }

  let outputValue = rational(0n);
  for (const output of recipe.outputs) {
    if (output.kind !== "item") continue;
    const itemValue = conversionItemValue(
      snapshot,
      initialSolver,
      output.itemId,
    );
    if (itemValue === null) {
      skip("exchange-output-unpriced");
      return null;
    }
    outputValue = add(outputValue, mul(itemValue, output.amount));
  }
  const net = sub(outputValue, otherInputCost);
  if (net.numerator <= 0n) {
    skip("exchange-non-positive-net");
    return null;
  }
  return { from, inputAmount, outputValueCopper: net, label };
}

/**
 * Derive currency opportunity costs, then solve the whole catalog.
 *
 * Coin is 1c by definition. Gem value is the latest `gems_to_gold`
 * quote (what selling a gem yields — the opportunity cost of holding
 * one; `gold_to_gems` is the higher buy-side rate and is not used
 * for valuation). Other currencies are priced by their best
 * vendor/exchange conversion route via core `valueCurrencies`.
 * Currencies with no route stay unpriced: solver branches needing
 * them are infeasible (never silently zero), and they are reported.
 */
export function prepareCompute(
  snapshot: CatalogSnapshot,
  computedAt: Date,
): PreparedCompute {
  const knownValues = new Map<string, Rational>([
    [COIN_CURRENCY, rational(1n)],
  ]);
  const gemQuote = snapshot.exchangeQuotes.get("gems_to_gold");
  if (gemQuote) {
    knownValues.set("gem", rationalFromDecimal(String(gemQuote.coinsPerGem)));
  }

  const initialSolver = createSolver(snapshot.catalog, {
    currencyValues: knownValues,
  });
  const derived = deriveCurrencyEdges(snapshot, initialSolver, knownValues);
  const valuations = valueCurrencies(derived.edges);
  const currencyValues = new Map(knownValues);
  for (const [currencyId, value] of currencyValuesFromEdges(derived.edges)) {
    const known = currencyValues.get(currencyId);
    // A vendor route can beat the exchange quote for gems; keep best.
    if (!known || compare(value, known) > 0) {
      currencyValues.set(currencyId, value);
    }
  }

  const referenced = new Set<string>();
  for (const recipe of [
    ...snapshot.catalog.recipes,
    ...(snapshot.catalog.forgeRecipes ?? []),
  ]) {
    for (const ingredient of recipe.ingredients) {
      if (ingredient.kind === "currency") referenced.add(ingredient.currencyId);
    }
  }
  for (const { offer } of snapshot.vendorOfferRows) {
    referenced.add(offer.currencyId);
  }
  for (const recipe of snapshot.exchangeRecipes) {
    for (const amount of [...recipe.inputs, ...recipe.outputs]) {
      if (amount.kind === "currency") referenced.add(amount.currencyId);
    }
  }
  for (const drop of snapshot.containerDrops) {
    if (drop.currencyId) referenced.add(drop.currencyId);
  }
  const unpricedCurrencies = [...referenced]
    .filter((id) => !currencyValues.has(id))
    .sort();

  const solver = createSolver(snapshot.catalog, { currencyValues });
  const results = solver.solveAll(snapshot.itemIds);

  return {
    snapshot,
    computedAt,
    currencyValues,
    currencyValuations: valuations,
    unpricedCurrencies,
    solver,
    results,
    provisionalReasons: provisionalReasons(snapshot),
    currencyEdgeStats: {
      vendorEdges: derived.vendorEdges,
      exchangeEdges: derived.exchangeEdges,
      skipped: [...derived.skipped.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => a.reason.localeCompare(b.reason)),
    },
  };
}

/** Shallow direct-ingredient node: no `ingredients` key, by design. */
function shallowIngredient(node: BreakdownNode): Record<string, unknown> {
  return {
    itemId: node.itemId,
    quantity: rationalJson(node.quantity),
    method: node.method,
    totalCost: node.totalCost === null ? null : rationalJson(node.totalCost),
    ...(node.method === "craft" && node.recipeId !== undefined
      ? { recipeId: node.recipeId }
      : {}),
    ...(node.method === "forge" && node.recipeId !== undefined
      ? { forgeRecipeId: node.recipeId }
      : {}),
    ...(node.vendorName ? { vendorName: node.vendorName } : {}),
    currencyCosts: node.currencyCosts.map((cost) => ({
      currencyId: cost.currencyId,
      amount: rationalJson(cost.amount),
    })),
  };
}

/**
 * `computed_costs` rows for every item, including unavailable ones
 * (method `unavailable`, null costs, reasons in the breakdown) so a
 * missing row unambiguously means "not computed yet".
 *
 * Column semantics (README.md): `method` is the cheapest
 * acquisition overall; `recipe_id`/`cost_to_craft` are the cheapest
 * *craft* recipe and its per-unit cost (null when no craft branch is
 * feasible, even if buying/forging/vendor works — the forge recipe
 * id lives in the breakdown because `recipe_id` FKs `recipes`);
 * `direct_buy` is the buy-order price (+1c); `sell_value` is list
 * price (−1c) net of TP fees; `profit` is sell_value − cost_to_craft.
 * Integer columns round half up from the exact rationals kept in the
 * breakdown.
 */
export function materializeComputedCosts(
  prepared: PreparedCompute,
): ComputedCostRow[] {
  const { snapshot, computedAt } = prepared;
  const provisional = prepared.provisionalReasons.length > 0;
  const rows: ComputedCostRow[] = [];

  for (const itemId of snapshot.itemIds) {
    const result = prepared.results.get(itemId) as UnitCostResult;
    const quote = snapshot.catalog.prices.get(itemId);
    const directBuy = priceToBuy(quote, "buy-order");
    const sell = sellValue(quote, "list");

    let craftCost: Rational | null = null;
    let craftRecipeId: number | null = null;
    for (const alternative of result.alternatives) {
      if (alternative.method !== "craft" || alternative.unitCost === null) {
        continue;
      }
      if (craftCost === null || compare(alternative.unitCost, craftCost) < 0) {
        craftCost = alternative.unitCost;
        craftRecipeId = alternative.recipeId ?? null;
      }
    }
    const profit =
      sell !== null && craftCost !== null ? sub(sell, craftCost) : null;
    const acquisitionProfit =
      sell !== null && result.unitCost !== null
        ? sub(sell, result.unitCost)
        : null;
    const node = result.breakdown;

    rows.push({
      itemId,
      recipeId: craftRecipeId,
      method: result.method,
      costToCraft: roundedCopper(craftCost),
      directBuy: directBuy === null ? null : copperToNumber(directBuy),
      sellValue: roundedCopper(sell),
      profit: roundedCopper(profit),
      breakdown: {
        version: 1,
        method: result.method,
        feasible: result.feasible,
        unitCost:
          result.unitCost === null ? null : rationalJson(result.unitCost),
        craftCost: craftCost === null ? null : rationalJson(craftCost),
        directBuy:
          directBuy === null ? null : rationalJson(rational(directBuy)),
        sellValue: sell === null ? null : rationalJson(sell),
        profit: profit === null ? null : rationalJson(profit),
        acquisitionProfit:
          acquisitionProfit === null ? null : rationalJson(acquisitionProfit),
        ...(result.method === "craft" && result.recipeId !== undefined
          ? { recipeId: result.recipeId }
          : {}),
        ...(result.method === "forge" && result.recipeId !== undefined
          ? { forgeRecipeId: result.recipeId }
          : {}),
        ...(node.vendorName ? { vendorName: node.vendorName } : {}),
        ...(node.reason ? { reason: node.reason } : {}),
        currencyCosts: node.currencyCosts.map((cost) => ({
          currencyId: cost.currencyId,
          amount: rationalJson(cost.amount),
        })),
        // Direct ingredients only — expand via each ingredient's own
        // computed_costs row. Never serialize the full tree here.
        ingredients: node.ingredients.map(shallowIngredient),
        alternatives: result.alternatives.map((alternative) => ({
          method: alternative.method,
          ...(alternative.method === "craft" &&
          alternative.recipeId !== undefined
            ? { recipeId: alternative.recipeId }
            : {}),
          ...(alternative.method === "forge" &&
          alternative.recipeId !== undefined
            ? { forgeRecipeId: alternative.recipeId }
            : {}),
          unitCost:
            alternative.unitCost === null
              ? null
              : rationalJson(alternative.unitCost),
          ...(alternative.reason ? { reason: alternative.reason } : {}),
        })),
        provisional,
        provisionalReasons: [...prepared.provisionalReasons],
        snapshotAt: snapshot.snapshotAt.toISOString(),
        priceAsOf: snapshot.priceRange?.newest.toISOString() ?? null,
      },
      computedAt,
    });
  }
  return rows;
}

/** Freshness/provenance metadata stored in app_state with each write. */
export function computeMetadata(
  prepared: PreparedCompute,
  counts: Record<string, number>,
): Record<string, unknown> {
  const { snapshot } = prepared;
  const currencyValues: Record<string, unknown> = {};
  for (const [currencyId, value] of [...prepared.currencyValues.entries()].sort(
    (a, b) => a[0].localeCompare(b[0]),
  )) {
    currencyValues[currencyId] = {
      copperPerUnit: rationalToString(value),
      ...(prepared.currencyValuations.get(currencyId)?.via
        ? { via: prepared.currencyValuations.get(currencyId)?.via }
        : currencyId === COIN_CURRENCY
          ? { via: "definition" }
          : currencyId === "gem"
            ? { via: "exchange:gems_to_gold" }
            : {}),
    };
  }
  const exchangeQuotes: Record<string, unknown> = {};
  for (const [pair, quote] of snapshot.exchangeQuotes) {
    exchangeQuotes[pair] = {
      coinsPerGem: quote.coinsPerGem,
      quantity: quote.quantity,
      recordedAt: quote.recordedAt.toISOString(),
    };
  }
  return {
    version: 1,
    computedAt: prepared.computedAt.toISOString(),
    snapshotAt: snapshot.snapshotAt.toISOString(),
    priceAsOf: snapshot.priceRange?.newest.toISOString() ?? null,
    oldestPriceAt: snapshot.priceRange?.oldest.toISOString() ?? null,
    priceCount: snapshot.priceRange?.count ?? 0,
    pricesLastFullCycleAt:
      snapshot.pricesLastFullCycleAt?.toISOString() ?? null,
    exchangeQuotes,
    provisional: prepared.provisionalReasons.length > 0,
    provisionalReasons: [...prepared.provisionalReasons],
    currencyValues,
    unpricedCurrencies: [...prepared.unpricedCurrencies],
    counts,
  };
}

/** job_runs.details payload: counts, freshness, diagnostics samples. */
export function computeDetails(
  prepared: PreparedCompute,
  counts: Record<string, number>,
): Record<string, unknown> {
  const { snapshot } = prepared;
  const diagnostics = snapshot.diagnostics;
  return {
    ...computeMetadata(prepared, counts),
    currencyEdges: prepared.currencyEdgeStats,
    diagnostics: {
      invalidRecipes: sample(diagnostics.invalidRecipes),
      invalidRecipeCount: diagnostics.invalidRecipes.length,
      invalidForgeRecipes: sample(diagnostics.invalidForgeRecipes),
      invalidForgeRecipeCount: diagnostics.invalidForgeRecipes.length,
      invalidVendorOffers: sample(diagnostics.invalidVendorOffers),
      invalidVendorOfferCount: diagnostics.invalidVendorOffers.length,
      invalidExchangeRecipes: sample(diagnostics.invalidExchangeRecipes),
      invalidExchangeRecipeCount: diagnostics.invalidExchangeRecipes.length,
      invalidContainerDropCount: diagnostics.invalidContainerDropIds.length,
      invalidSalvageEntryCount: diagnostics.invalidSalvageEntryIds.length,
      ignoredNonTradablePrices: diagnostics.ignoredNonTradablePrices,
      unknownCurrencyIds: diagnostics.unknownCurrencyIds,
    },
    catalog: {
      items: snapshot.itemIds.length,
      recipes: snapshot.catalog.recipes.length,
      forgeRecipes: snapshot.catalog.forgeRecipes?.length ?? 0,
      vendorOffers: snapshot.vendorOfferRows.length,
      exchangeRecipes: snapshot.exchangeRecipes.length,
      containerDrops: snapshot.containerDrops.length,
      salvageEntries: snapshot.salvageEntries.length,
    },
  };
}

/** Counts by winning method, for metadata/details. */
export function methodCounts(
  prepared: PreparedCompute,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const result of prepared.results.values()) {
    counts[result.method] = (counts[result.method] ?? 0) + 1;
  }
  return counts;
}
