import {
  COIN_CURRENCY,
  add,
  compare,
  containerExpectedValue,
  contentsCompleteness,
  craftProfit,
  copperToNumber,
  createSolver,
  currencyValuesFromEdges,
  delta,
  maxRational,
  mul,
  neg,
  priceToBuy,
  rankByMetric,
  rational,
  rationalFromDecimal,
  rationalFromInt,
  rationalToNumber,
  rationalToString,
  guaranteedYieldObservations,
  resolveYields,
  roundCopper,
  salvageExpectedValue,
  spread,
  sellValue,
  sub,
  valueCurrencies,
  type BreakdownNode,
  type ConversionEdge,
  type CurrencyValuation,
  type ExpectedDrop,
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
  // exists in the schema, so this is a best-route value).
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

/** Cheapest feasible craft alternative for an item, if any. */
function bestCraft(result: UnitCostResult): {
  craftCost: Rational | null;
  craftRecipeId: number | null;
} {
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
  return { craftCost, craftRecipeId };
}

/**
 * `computed_costs` rows for every item, including unavailable ones
 * (method `unavailable`, null costs, reasons in the breakdown) so a
 * missing row unambiguously means "not computed yet".
 *
 * Column semantics: `method` is the cheapest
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

    const { craftCost, craftRecipeId } = bestCraft(result);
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

/** Rows kept per ranking category (web shows a prefix). */
export const RANKING_LIMIT = 25;

/** Categories owned by the EV compute job. */
export const EV_CATEGORIES = [
  "salvage-profit",
  "container-profit",
  "forge-profit",
] as const;

export interface RankingMaterialization {
  rows: RankingRow[];
  /** Group/skip counters for job_runs.details. */
  stats: Record<string, number>;
}

function rankingRows(
  prepared: PreparedCompute,
  category: string,
  entries: readonly { itemId: number; metric: Rational | null }[],
  // Rank by metric descending but store metric * sign (delta-down
  // ranks by magnitude, stores the actual negative percent).
  storedMetricSign: 1 | -1 = 1,
): RankingRow[] {
  return rankByMetric(
    entries.map((entry) => ({ ...entry, payload: null })),
    RANKING_LIMIT,
  ).map((entry, index) => ({
    category,
    rank: index + 1,
    itemId: entry.itemId,
    metric: rationalToNumber(entry.metric) * storedMetricSign,
    computedAt: prepared.computedAt,
  }));
}

/**
 * Value of an EV drop: sell it (list net), else vendor it, else use
 * it (replacement cost). Null when none prices it — the group is
 * then excluded from rankings rather than understated.
 */
function dropItemValue(
  prepared: PreparedCompute,
  itemId: number,
): Rational | null {
  const sold = sellValue(prepared.snapshot.catalog.prices.get(itemId), "list");
  if (sold !== null) return sold;
  const vendorValue = prepared.snapshot.items.get(itemId)?.vendorValue ?? 0;
  if (vendorValue > 0) return rationalFromInt(vendorValue);
  return prepared.results.get(itemId)?.unitCost ?? null;
}

function expectedDrops(
  rows: readonly {
    dropItemId?: number | null;
    resultItemId?: number;
    currencyId?: string | null;
    averageCount: number;
    sampleSize: number | null;
    source: string;
  }[],
): ExpectedDrop[] {
  return rows.map((row) => ({
    ...(row.resultItemId !== undefined
      ? { itemId: row.resultItemId }
      : row.dropItemId !== null && row.dropItemId !== undefined
        ? { itemId: row.dropItemId }
        : { currencyId: row.currencyId as string }),
    averageCount: rationalFromDecimal(String(row.averageCount)),
    ...(row.sampleSize !== null ? { sampleSize: row.sampleSize } : {}),
    source: row.source,
  }));
}

function bestPerItem(
  candidates: readonly { itemId: number; profit: Rational }[],
): { itemId: number; metric: Rational }[] {
  const best = new Map<number, Rational>();
  for (const candidate of candidates) {
    if (candidate.profit.numerator <= 0n) continue;
    const existing = best.get(candidate.itemId);
    if (!existing || compare(candidate.profit, existing) > 0) {
      best.set(candidate.itemId, candidate.profit);
    }
  }
  return [...best.entries()].map(([itemId, metric]) => ({ itemId, metric }));
}

/**
 * Salvage / container / forge EV rankings (metric = expected profit
 * in copper per item/container/forge batch, best route per item,
 * positive profit only).
 *
 * Yield observations from every source resolve to one canonical
 * yield per drop/result (core `resolveYields`), so wiki and curated
 * rows describing the same drop never double-count. Schema limits,
 * honestly: `exchange_recipes` has no ingestion yet; kit uses come from
 * `items.details.charges` because the schema has no kit-uses column
 * (groups whose kit charges are unknown are skipped, not assumed);
 * forge recipes are deterministic only — chance-outcome tables
 * (precursor gamble) have no schema representation, so core
 * `forgeExpectedValue` has no materialized input yet.
 */
export function materializeEvRankings(
  prepared: PreparedCompute,
): RankingMaterialization {
  const { snapshot } = prepared;
  const stats: Record<string, number> = {};
  const bump = (key: string, by = 1) => {
    stats[key] = (stats[key] ?? 0) + by;
  };
  const itemValue = (itemId: number) => dropItemValue(prepared, itemId);
  const currencyValue = (currencyId: string) =>
    prepared.currencyValues.get(currencyId) ?? null;

  // --- Salvage -----------------------------------------------------
  const invalidSalvage = new Set(snapshot.diagnostics.invalidSalvageEntryIds);
  interface SalvageGroup {
    targetItemIds: number[] | null; // null: generic type/rarity target
    itemType: string | null;
    rarity: string | null;
    kitItemId: number | null;
    rows: (typeof snapshot.salvageEntries)[number][];
    invalid: boolean;
  }
  const salvageGroups = new Map<string, SalvageGroup>();
  for (const row of snapshot.salvageEntries) {
    // Source is not part of the group: competing observations of
    // the same result resolve to one canonical yield below.
    const key = JSON.stringify([
      row.itemId,
      row.itemType,
      row.rarity,
      row.kitItemId,
    ]);
    const group = salvageGroups.get(key) ?? {
      targetItemIds: row.itemId !== null ? [row.itemId] : null,
      itemType: row.itemType,
      rarity: row.rarity,
      kitItemId: row.kitItemId,
      rows: [],
      invalid: false,
    };
    group.rows.push(row);
    if (invalidSalvage.has(row.id)) group.invalid = true;
    salvageGroups.set(key, group);
  }
  bump("salvageGroups", salvageGroups.size);
  const salvageCandidates: { itemId: number; profit: Rational }[] = [];
  for (const group of salvageGroups.values()) {
    if (group.rows.every((row) => invalidSalvage.has(row.id))) {
      bump("salvageInvalidGroups");
      continue;
    }
    if (group.kitItemId === null) {
      bump("salvageNoKitGroups");
      continue;
    }
    const kitItem = snapshot.items.get(group.kitItemId);
    const charges = kitItem?.details?.charges;
    if (
      typeof charges !== "number" ||
      !Number.isSafeInteger(charges) ||
      charges <= 0
    ) {
      bump("salvageKitUsesUnknownGroups");
      continue;
    }
    const kitCost = prepared.results.get(group.kitItemId)?.unitCost;
    if (!kitCost) {
      bump("salvageKitUnpricedGroups");
      continue;
    }
    const resolvedSalvage = resolveYields(
      group.rows.filter((row) => !invalidSalvage.has(row.id)),
      (row) => `item:${row.resultItemId}`,
      { now: prepared.computedAt },
    );
    const ev = salvageExpectedValue(
      expectedDrops([...resolvedSalvage.values()].map((r) => r.winner)),
      itemValue,
      { kitCost, uses: charges },
      { currencyValue },
    );
    if (ev.unpriced.length > 0) {
      bump("salvageUnpricedGroups");
      continue;
    }
    const targets =
      group.targetItemIds ??
      snapshot.itemIds.filter((itemId) => {
        const item = snapshot.items.get(itemId);
        return (
          item !== undefined &&
          (group.itemType === null || item.type === group.itemType) &&
          (group.rarity === null || item.rarity === group.rarity)
        );
      });
    if (targets.length === 0) bump("salvageNoTargetGroups");
    for (const itemId of targets) {
      const itemCost = prepared.results.get(itemId)?.unitCost;
      if (!itemCost || itemCost.numerator <= 0n) continue;
      salvageCandidates.push({
        itemId,
        profit: sub(ev.netValue, itemCost),
      });
    }
  }

  // --- Containers --------------------------------------------------
  const invalidDrops = new Set(snapshot.diagnostics.invalidContainerDropIds);
  type ContainerObservation = {
    containerItemId: number;
    dropItemId: number | null;
    currencyId: string | null;
    averageCount: number;
    sampleSize: number | null;
    source: string;
    observedAt: Date | null;
    method: string | null;
    invalid: boolean;
  };
  const containerObservations: ContainerObservation[] = [
    ...snapshot.containerDrops.map((row) => ({
      ...row,
      invalid: invalidDrops.has(row.id),
    })),
    // Exact guaranteed contents are yields; Chance/Choice contents
    // never become numeric yields, they only flag completeness.
    ...guaranteedYieldObservations(snapshot.containerContents).map((row) => ({
      ...row,
      observedAt: null,
      method: row.method ?? null,
      invalid: false,
    })),
  ];
  const containerGroups = new Map<
    number,
    { containerItemId: number; rows: ContainerObservation[] }
  >();
  for (const row of containerObservations) {
    const group = containerGroups.get(row.containerItemId) ?? {
      containerItemId: row.containerItemId,
      rows: [],
    };
    group.rows.push(row);
    containerGroups.set(row.containerItemId, group);
  }
  const contentsByContainer = new Map<
    number,
    (typeof snapshot.containerContents)[number][]
  >();
  for (const content of snapshot.containerContents) {
    const list = contentsByContainer.get(content.containerItemId) ?? [];
    list.push(content);
    contentsByContainer.set(content.containerItemId, list);
  }
  bump("containerGroups", containerGroups.size);
  const containerCandidates: { itemId: number; profit: Rational }[] = [];
  for (const group of containerGroups.values()) {
    if (group.rows.every((row) => row.invalid)) {
      bump("containerInvalidGroups");
      continue;
    }
    const resolvedDrops = resolveYields(
      group.rows.filter((row) => !row.invalid),
      (row) =>
        row.dropItemId !== null
          ? `item:${row.dropItemId}`
          : `currency:${row.currencyId}`,
      { now: prepared.computedAt },
    );
    const completeness = contentsCompleteness(
      contentsByContainer.get(group.containerItemId) ?? [],
      new Set(resolvedDrops.keys()),
    );
    if (completeness.missingYieldContents > 0) {
      bump("containerMissingYieldContents");
    }
    if (completeness.unlistedYieldDrops > 0) {
      bump("containerUnlistedYieldDrops");
    }
    const containerCost = prepared.results.get(group.containerItemId)?.unitCost;
    if (!containerCost || containerCost.numerator <= 0n) {
      bump("containerUnpricedCostGroups");
      continue;
    }
    const ev = containerExpectedValue(
      expectedDrops([...resolvedDrops.values()].map((r) => r.winner)),
      itemValue,
      {
        currencyValue,
        containerCost,
      },
    );
    if (ev.unpriced.length > 0) {
      bump("containerUnpricedGroups");
      continue;
    }
    if (ev.profitVsBuy !== null) {
      containerCandidates.push({
        itemId: group.containerItemId,
        profit: ev.profitVsBuy,
      });
    }
  }

  // --- Forge (deterministic recipes) -------------------------------
  const forgeById = new Map(
    (snapshot.catalog.forgeRecipes ?? []).map((recipe) => [recipe.id, recipe]),
  );
  const forgeCandidates: { itemId: number; profit: Rational }[] = [];
  for (const itemId of snapshot.itemIds) {
    const result = prepared.results.get(itemId);
    if (!result) continue;
    const sold = sellValue(snapshot.catalog.prices.get(itemId), "list");
    for (const alternative of result.alternatives) {
      if (alternative.method !== "forge" || alternative.unitCost === null) {
        continue;
      }
      bump("forgeRecipesEvaluated");
      if (sold === null) {
        bump("forgeOutputUnpriced");
        continue;
      }
      const recipe =
        alternative.recipeId !== undefined
          ? forgeById.get(alternative.recipeId)
          : undefined;
      const outputCount = rationalFromInt(recipe?.outputCount ?? 1);
      forgeCandidates.push({
        itemId,
        profit: mul(sub(sold, alternative.unitCost), outputCount),
      });
    }
  }

  const rows = [
    ...rankingRows(prepared, "salvage-profit", bestPerItem(salvageCandidates)),
    ...rankingRows(
      prepared,
      "container-profit",
      bestPerItem(containerCandidates),
    ),
    ...rankingRows(prepared, "forge-profit", bestPerItem(forgeCandidates)),
  ];
  return { rows, stats };
}

/** Categories owned by the front-page compute job. */
export const FRONT_PAGE_CATEGORIES = [
  "spread-profit",
  "spread-roi",
  "craft-profit",
  "craft-roi",
  "delta-up",
  "delta-down",
] as const;

/**
 * Anti-noise guards for front-page rankings. A one-unit order book
 * can show any spread; ROI on a few copper is meaningless. These are
 * presentation thresholds, not math: the underlying per-item values
 * remain in computed_costs/prices for the tool pages.
 */
export const MIN_BOOK_QUANTITY = 10;
export const MIN_ROI_BASIS_COPPER = 50n;
export const MIN_DELTA_REFERENCE_COPPER = 50;

/**
 * Front-page rankings. Metric semantics per category:
 *  - spread-profit: flip profit, copper (buy order -> relist, fees in)
 *  - spread-roi: flip profit / buy-order cost (fraction)
 *  - craft-profit: sell value - cheapest craft cost, copper
 *  - craft-roi: craft profit / craft cost (fraction)
 *  - delta-up / delta-down: sell-price percent change vs the latest
 *    daily bucket at/before 7 days ago (fraction, signed)
 * Positive-profit categories only; deterministic tie-break by item id
 * (core rankByMetric). No velocity exists in the schema, so
 * profit-per-day cannot be materialized honestly — quantities are
 * book depth, not sales velocity, and are used only as guards.
 */
export function materializeFrontPageRankings(
  prepared: PreparedCompute,
): RankingMaterialization {
  const { snapshot } = prepared;
  const stats: Record<string, number> = {};
  const bump = (key: string, by = 1) => {
    stats[key] = (stats[key] ?? 0) + by;
  };

  const spreadProfit: { itemId: number; metric: Rational }[] = [];
  const spreadRoi: { itemId: number; metric: Rational }[] = [];
  const craftProfitEntries: { itemId: number; metric: Rational }[] = [];
  const craftRoi: { itemId: number; metric: Rational }[] = [];
  const deltaUp: { itemId: number; metric: Rational }[] = [];
  const deltaDown: { itemId: number; metric: Rational }[] = [];

  for (const itemId of snapshot.itemIds) {
    const quote = snapshot.catalog.prices.get(itemId);
    const buyQuantity = quote?.buyQuantity ?? 0;
    const sellQuantity = quote?.sellQuantity ?? 0;

    const flip = spread(quote);
    if (flip !== null && flip.profit > 0n) {
      if (
        buyQuantity >= MIN_BOOK_QUANTITY &&
        sellQuantity >= MIN_BOOK_QUANTITY
      ) {
        bump("spreadEvaluated");
        spreadProfit.push({ itemId, metric: rational(flip.profit) });
        if (flip.buyCost >= MIN_ROI_BASIS_COPPER) {
          spreadRoi.push({ itemId, metric: flip.roi });
        }
      } else {
        bump("spreadThinBookExcluded");
      }
    }

    const result = prepared.results.get(itemId);
    if (result) {
      const { craftCost } = bestCraft(result);
      if (craftCost !== null) {
        const profit = craftProfit(craftCost, quote, "list");
        if (profit.profit !== null && profit.profit.numerator > 0n) {
          if (
            sellQuantity >= MIN_BOOK_QUANTITY &&
            buyQuantity >= MIN_BOOK_QUANTITY
          ) {
            bump("craftEvaluated");
            craftProfitEntries.push({ itemId, metric: profit.profit });
            if (
              profit.roi !== null &&
              compare(craftCost, rational(MIN_ROI_BASIS_COPPER)) >= 0
            ) {
              craftRoi.push({ itemId, metric: profit.roi });
            }
          } else {
            bump("craftThinBookExcluded");
          }
        }
      }
    }

    const reference = snapshot.deltaReference.get(itemId);
    const currentSell = quote?.sellPrice ?? null;
    if (
      reference &&
      currentSell !== null &&
      currentSell > 0n &&
      reference.sellPrice >= MIN_DELTA_REFERENCE_COPPER &&
      sellQuantity >= MIN_BOOK_QUANTITY
    ) {
      const movement = delta(currentSell, BigInt(reference.sellPrice));
      if (movement.percent !== null && movement.percent.numerator !== 0n) {
        bump("deltaEvaluated");
        if (movement.percent.numerator > 0n) {
          deltaUp.push({ itemId, metric: movement.percent });
        } else {
          // Rank by magnitude; store the signed percent.
          deltaDown.push({ itemId, metric: neg(movement.percent) });
        }
      }
    }
  }

  const rows = [
    ...rankingRows(prepared, "spread-profit", spreadProfit),
    ...rankingRows(prepared, "spread-roi", spreadRoi),
    ...rankingRows(prepared, "craft-profit", craftProfitEntries),
    ...rankingRows(prepared, "craft-roi", craftRoi),
    ...rankingRows(prepared, "delta-up", deltaUp),
    ...rankingRows(prepared, "delta-down", deltaDown, -1),
  ];
  return { rows, stats };
}
