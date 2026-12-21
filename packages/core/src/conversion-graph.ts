/**
 * Currency conversion graph: the best route from a currency (or item)
 * to gold, as an explicit path instead of a single opaque number.
 *
 * `valueCurrencies` in currency.ts answers "what is one unit worth?"
 * for the solver. This module answers the follow-up a person asks:
 * "worth that much *how*?" Nodes are currencies, items, and gold
 * itself; directed edges are the conversions that actually exist in
 * the game — buying from a vendor, an exchange recipe, selling on the
 * Trading Post, selling to a merchant. The best route is the simple
 * path to gold with the highest exact copper-per-unit yield, and the
 * result carries every step so a page can show its working.
 *
 * Two honesty rules are baked in:
 *
 * - Trading Post edges are net of fees, using the same convention as
 *   the rest of core: list undercutting the lowest sell listing by
 *   1c, then the exact integer listing + exchange fees come out
 *   (`sellValue(quote, "list")`). A route never quotes the gross
 *   listing price as if the fees were free.
 * - Caps travel with the path. When an edge is known to be limited
 *   (a daily vendor cap, say), the result reports how many units of
 *   the *starting* currency that cap lets through per period, so a
 *   great rate that only works ten times a day is not presented as
 *   the value of a stockpile of ten thousand. Edges whose cap is not
 *   known simply carry none; callers must say so rather than imply
 *   the route is unlimited.
 *
 * Cycle safety: paths never revisit a node, so a value-creating
 * cycle (A -> B -> A at a profit, which the game does not actually
 * offer) cannot inflate a valuation or loop forever. A cycle with a
 * genuine exit to gold still prices through the exit.
 */
import { netProceeds } from "./money.js";
import { compare, div, mul, rational, type Rational } from "./rational.js";
import { priceToSell, sellValue } from "./solver.js";
import type { CurrencyId, ItemId, PriceQuote } from "./types.js";

/** The sink every route aims at: amounts are copper. */
export const GOLD_NODE_ID = "gold";

export function currencyNodeId(currencyId: CurrencyId): string {
  return `currency:${currencyId}`;
}

export function itemNodeId(itemId: ItemId): string {
  return `item:${itemId}`;
}

export type ConversionNodeKind = "currency" | "item" | "gold";

export interface ConversionNode {
  id: string;
  kind: ConversionNodeKind;
  /** Human-readable name for display; falls back to the id. */
  label?: string;
  currencyId?: CurrencyId;
  itemId?: ItemId;
}

export type ConversionEdgeKind =
  "vendor" | "exchange" | "trading-post" | "merchant" | "definition";

/**
 * A known limit on an edge, in units of the edge's input per period
 * (e.g. at most 10 purchases a day: maxInputAmount is 10 times the
 * per-purchase cost). Absent means "not known", never "unlimited".
 */
export interface ConversionCap {
  maxInputAmount: Rational;
  /** e.g. "day". Caps are only combined when periods agree. */
  period?: string;
  note?: string;
}

export interface ConversionGraphEdge {
  /** Stable, unique id; also the deterministic tie-breaker. */
  id: string;
  from: string;
  to: string;
  /** Spend this much of `from`... */
  inputAmount: Rational;
  /** ...to receive this much of `to`. Both must be positive. */
  outputAmount: Rational;
  kind: ConversionEdgeKind;
  /** Human-readable step, e.g. "Buy from Laurel Merchant". */
  label?: string;
  cap?: ConversionCap;
}

/** Output per one unit of input, exact. */
export function conversionRate(edge: ConversionGraphEdge): Rational {
  return div(edge.outputAmount, edge.inputAmount);
}

/**
 * Item -> gold by listing it on the Trading Post, net of both fees
 * (core's usual "list" convention). Null when there is no sell
 * listing to undercut, or the fees would eat the whole price.
 */
export function tradingPostSaleEdge(
  itemId: ItemId,
  quote: PriceQuote | undefined,
  label?: string,
): ConversionGraphEdge | null {
  const value = sellValue(quote, "list");
  if (value === null || value.numerator <= 0n) return null;
  return {
    id: `trading-post:${itemId}`,
    from: itemNodeId(itemId),
    to: GOLD_NODE_ID,
    inputAmount: rational(1n),
    outputAmount: value,
    kind: "trading-post",
    label: label ?? "Sell on the Trading Post (after fees)",
  };
}

/**
 * Item -> gold by selling to a merchant at its vendor value. No fees,
 * no listing wait; often the only exit for account-bound items.
 */
export function merchantSaleEdge(
  itemId: ItemId,
  vendorValueCopper: number | bigint,
  label?: string,
): ConversionGraphEdge | null {
  const value =
    typeof vendorValueCopper === "bigint"
      ? vendorValueCopper
      : Number.isSafeInteger(vendorValueCopper)
        ? BigInt(vendorValueCopper)
        : null;
  if (value === null || value <= 0n) return null;
  return {
    id: `merchant:${itemId}`,
    from: itemNodeId(itemId),
    to: GOLD_NODE_ID,
    inputAmount: rational(1n),
    outputAmount: rational(value),
    kind: "merchant",
    label: label ?? "Sell to a merchant",
  };
}

/**
 * The gross listing price a Trading Post edge was derived from, for
 * display ("listed at X, keeps Y after fees"). Null for other edges
 * is the caller's concern; this just exposes the fee math.
 */
export function tradingPostNetCopper(quote: PriceQuote | undefined): {
  listPrice: bigint;
  netCopper: bigint;
} | null {
  const listPrice = priceToSell(quote);
  if (listPrice === null) return null;
  return { listPrice, netCopper: netProceeds(listPrice) };
}

export interface ConversionPathStep {
  edge: ConversionGraphEdge;
  /** Amount of `edge.from` consumed per one unit of the start node. */
  amountInPerUnit: Rational;
  /** Amount of `edge.to` received per one unit of the start node. */
  amountOutPerUnit: Rational;
}

export interface LimitingCap {
  /** Starting-currency units the tightest known cap lets through. */
  maxStartUnits: Rational;
  period?: string;
  note?: string;
  /** Id of the edge whose cap binds. */
  edgeId: string;
}

export interface ConversionPath {
  from: string;
  to: string;
  /** Exact target units (copper, for gold) per one unit of `from`. */
  valuePerUnit: Rational | null;
  /** Winning steps in order; empty when unpriced or already at target. */
  steps: ConversionPathStep[];
  /**
   * Tightest known cap along the route, translated back into starting
   * units. Null when no step has a known cap, or when known caps use
   * different periods and so cannot honestly be combined into one
   * number (the per-step caps are still on the steps).
   */
  limitingCap: LimitingCap | null;
  /** True when at least one step has a known cap. */
  hasKnownCap: boolean;
}

export interface ConversionGraphOptions {
  /** Node every route aims at. Default gold. */
  target?: string;
  /** Longest route considered, in edges. Default 8. */
  maxDepth?: number;
}

interface SearchResult {
  valuePerUnit: Rational | null;
  edges: ConversionGraphEdge[];
  /**
   * True when exploration was cut short by the visiting set or the
   * depth cap, so the result may depend on context and must not be
   * memoized for reuse from a different starting point.
   */
  tainted: boolean;
}

function validateEdges(edges: readonly ConversionGraphEdge[]): void {
  const seen = new Set<string>();
  for (const edge of edges) {
    if (seen.has(edge.id)) {
      throw new RangeError(`conversion graph: duplicate edge id ${edge.id}`);
    }
    seen.add(edge.id);
    if (edge.inputAmount.numerator <= 0n) {
      throw new RangeError(
        `conversion edge ${edge.id}: inputAmount must be positive`,
      );
    }
    if (edge.outputAmount.numerator <= 0n) {
      throw new RangeError(
        `conversion edge ${edge.id}: outputAmount must be positive`,
      );
    }
    if (edge.cap && edge.cap.maxInputAmount.numerator <= 0n) {
      throw new RangeError(
        `conversion edge ${edge.id}: cap maxInputAmount must be positive`,
      );
    }
  }
}

/**
 * Best route to the target for every node that appears in the edge
 * set (plus the target itself, worth 1 by definition). Nodes with no
 * route price as null with an empty path — never zero, which would
 * read as "worthless" instead of "we don't know a way to convert it".
 *
 * Ties break deterministically: higher value, then fewer hops, then
 * the lexicographically smaller sequence of edge ids, so the answer
 * does not depend on the order edges were supplied in.
 */
export function bestConversionPaths(
  edges: readonly ConversionGraphEdge[],
  options?: ConversionGraphOptions,
): Map<string, ConversionPath> {
  validateEdges(edges);
  const target = options?.target ?? GOLD_NODE_ID;
  const maxDepth = options?.maxDepth ?? 8;
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 1) {
    throw new RangeError(
      `conversion graph: maxDepth must be a positive integer: ${maxDepth}`,
    );
  }

  const byFrom = new Map<string, ConversionGraphEdge[]>();
  const nodes = new Set<string>([target]);
  for (const edge of [...edges].sort((a, b) => a.id.localeCompare(b.id))) {
    const list = byFrom.get(edge.from) ?? [];
    list.push(edge);
    byFrom.set(edge.from, list);
    nodes.add(edge.from);
    nodes.add(edge.to);
  }

  const memo = new Map<string, SearchResult>();

  function better(
    candidate: SearchResult,
    incumbent: SearchResult | null,
  ): boolean {
    if (candidate.valuePerUnit === null) return false;
    if (incumbent === null || incumbent.valuePerUnit === null) return true;
    const byValue = compare(candidate.valuePerUnit, incumbent.valuePerUnit);
    if (byValue !== 0) return byValue > 0;
    if (candidate.edges.length !== incumbent.edges.length) {
      return candidate.edges.length < incumbent.edges.length;
    }
    const a = candidate.edges.map((e) => e.id).join("\n");
    const b = incumbent.edges.map((e) => e.id).join("\n");
    return a < b;
  }

  function search(
    node: string,
    visiting: ReadonlySet<string>,
    depth: number,
  ): SearchResult {
    if (node === target) {
      return { valuePerUnit: rational(1n), edges: [], tainted: false };
    }
    const cached = memo.get(node);
    // A memoized route is only reusable if it still fits the depth
    // budget from here; otherwise recompute with what is left.
    if (cached && depth + cached.edges.length <= maxDepth) return cached;
    if (depth >= maxDepth) {
      return { valuePerUnit: null, edges: [], tainted: true };
    }
    const next = new Set(visiting).add(node);
    let best: SearchResult | null = null;
    let tainted = false;
    for (const edge of byFrom.get(node) ?? []) {
      if (next.has(edge.to)) {
        // Revisiting a node would make the path a cycle; skip it, and
        // remember this node's value was computed with one hand tied.
        tainted = true;
        continue;
      }
      const downstream = search(edge.to, next, depth + 1);
      if (downstream.tainted) tainted = true;
      if (downstream.valuePerUnit === null) continue;
      const candidate: SearchResult = {
        valuePerUnit: mul(conversionRate(edge), downstream.valuePerUnit),
        edges: [edge, ...downstream.edges],
        tainted: downstream.tainted,
      };
      if (better(candidate, best)) best = candidate;
    }
    const result: SearchResult = best
      ? { ...best, tainted }
      : { valuePerUnit: null, edges: [], tainted };
    if (!tainted) memo.set(node, result);
    return result;
  }

  const out = new Map<string, ConversionPath>();
  for (const node of nodes) {
    out.set(node, toPath(node, target, search(node, new Set(), 0)));
  }
  return out;
}

/** Best route for one starting node; null value when none exists. */
export function bestConversionPath(
  edges: readonly ConversionGraphEdge[],
  from: string,
  options?: ConversionGraphOptions,
): ConversionPath {
  const paths = bestConversionPaths(edges, options);
  return (
    paths.get(from) ?? {
      from,
      to: options?.target ?? GOLD_NODE_ID,
      valuePerUnit: null,
      steps: [],
      limitingCap: null,
      hasKnownCap: false,
    }
  );
}

function toPath(
  from: string,
  to: string,
  result: SearchResult,
): ConversionPath {
  const steps: ConversionPathStep[] = [];
  let amount = rational(1n);
  for (const edge of result.edges) {
    const amountOut = mul(amount, conversionRate(edge));
    steps.push({ edge, amountInPerUnit: amount, amountOutPerUnit: amountOut });
    amount = amountOut;
  }

  const capped = steps.filter((step) => step.edge.cap !== undefined);
  let limitingCap: LimitingCap | null = null;
  if (capped.length > 0) {
    const periods = new Set(capped.map((step) => step.edge.cap!.period));
    if (periods.size === 1) {
      for (const step of capped) {
        const cap = step.edge.cap!;
        const maxStartUnits = div(cap.maxInputAmount, step.amountInPerUnit);
        if (
          limitingCap === null ||
          compare(maxStartUnits, limitingCap.maxStartUnits) < 0
        ) {
          limitingCap = {
            maxStartUnits,
            ...(cap.period !== undefined ? { period: cap.period } : {}),
            ...(cap.note !== undefined ? { note: cap.note } : {}),
            edgeId: step.edge.id,
          };
        }
      }
    }
  }

  return {
    from,
    to,
    valuePerUnit: result.valuePerUnit,
    steps,
    limitingCap,
    hasKnownCap: capped.length > 0,
  };
}
