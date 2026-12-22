import {
  rational,
  rationalFromDecimal,
  rationalFromInt,
  rationalToNumber,
} from "@gw2-tools/core";
import {
  GOLD_NODE_ID,
  bestConversionPaths,
  currencyNodeId,
  itemNodeId,
  merchantSaleEdge,
  tradingPostSaleEdge,
  type ConversionEdgeKind,
  type ConversionGraphEdge,
} from "../../../../packages/core/src/conversion-graph";
import {
  currencies,
  exchangeRates,
  exchangeRecipes,
  items,
  pricesCurrent,
  vendorOffers,
  type Db,
} from "@gw2-tools/db";
import { asc, desc, inArray } from "drizzle-orm";
import { z } from "zod";

/**
 * The /currencies page data: every official currency in the
 * `currencies` table, priced by its best conversion route to gold.
 *
 * The graph is built fresh from the source tables rather than read
 * from the worker's materialized values, because the page's whole
 * point is showing the route, and the materialized metadata only
 * keeps a one-line "via". Edges:
 *
 * - vendor offers: spend a currency, receive an item;
 * - exchange recipes with a single currency input and a single
 *   item/currency output (multi-input recipes cannot honestly be one
 *   edge, so they are counted as skipped and the page says so);
 * - item exits: list on the Trading Post net of fees when the item
 *   is tradable and has a sell listing, or sell to a merchant at
 *   vendor value — core picks whichever actually pays more;
 * - coin is copper by definition, and gems convert at the latest
 *   recorded gems-to-gold quote (what selling a gem yields, the same
 *   side the worker values gems at).
 *
 * Vendor offers paid in coin are not currency conversion — that is
 * just shopping — so they are left out; otherwise coin could price
 * above 1c through a buy-low-sell-high loop.
 *
 * Source provenance follows the official-API-first rule: the
 * currency list, item/prices data, and the gem quote all come from
 * tables the worker fills from the official GW2 API (`/v2/currencies`,
 * `/v2/items`, `/v2/commerce/prices`, `/v2/commerce/exchange/*`).
 * Vendor offers are the exception — the official `/v2/vendors`
 * endpoint is disabled, so those rows come from the wiki, which is
 * also why the page carries wiki attribution when they are used.
 *
 * No table carries daily/weekly caps yet, so no edge gets a cap and
 * the page states that plainly instead of implying routes are
 * unlimited. Core already carries caps through a route for when the
 * data exists.
 */

/** Safety caps on rows scanned per request, as on the other tools. */
const MAX_VENDOR_OFFERS = 20_000;
const MAX_EXCHANGE_RECIPES = 1_000;

export interface CurrencyRouteStep {
  kind: ConversionEdgeKind;
  label: string;
  fromLabel: string;
  toLabel: string;
  /** Set when the step starts or ends at an item, for item links. */
  fromItemId: number | null;
  toItemId: number | null;
  fromItemIcon: string | null;
  toItemIcon: string | null;
  fromItemRarity?: string | null | undefined;
  toItemRarity?: string | null | undefined;
  fromCurrencyIcon?: string | null | undefined;
  toCurrencyIcon?: string | null | undefined;
  /** The edge's own terms: spend inputAmount, receive outputAmount. */
  inputAmount: number;
  outputAmount: number;
  /** Amounts per one unit of the starting currency. */
  amountInPerUnit: number;
  amountOutPerUnit: number;
}

export interface CurrencyConversionRow {
  currencyId: string;
  name: string;
  icon: string | null;
  /** Best-route copper per unit; null when no route prices it. */
  copperPerUnit: number | null;
  steps: CurrencyRouteStep[];
  /** Conversion edges leaving this currency (routes considered). */
  outgoingRoutes: number;
  /** Tightest known cap, in starting units; null = none in our data. */
  limitingCap: {
    maxStartUnits: number;
    period: string | null;
    note: string | null;
  } | null;
  hasKnownCap: boolean;
}

export interface CurrenciesData {
  currencies: CurrencyConversionRow[];
  pricedCount: number;
  unpricedNames: string[];
  edgeCounts: {
    vendor: number;
    exchange: number;
    tradingPost: number;
    merchant: number;
  };
  /** Exchange recipes that exist but are not single-input routes. */
  skippedExchangeRecipes: number;
  /** True when any route data is wiki-sourced (attribution applies). */
  hasWikiRoutes: boolean;
}

export const EMPTY_CURRENCIES: CurrenciesData = {
  currencies: [],
  pricedCount: 0,
  unpricedNames: [],
  edgeCounts: { vendor: 0, exchange: 0, tradingPost: 0, merchant: 0 },
  skippedExchangeRecipes: 0,
  hasWikiRoutes: false,
};

const exchangeAmountSchema = z.array(
  z.object({
    kind: z.enum(["item", "currency"]),
    itemId: z.number().int().optional(),
    currencyId: z.string().optional(),
    count: z.number().positive().finite(),
  }),
);

type ExchangeAmount = z.infer<typeof exchangeAmountSchema>[number];

/** Collapse repeated entries for the same item/currency into one. */
function aggregateAmounts(
  amounts: ExchangeAmount[],
): Map<string, ExchangeAmount> {
  const out = new Map<string, ExchangeAmount>();
  for (const amount of amounts) {
    const key =
      amount.kind === "item"
        ? `item:${amount.itemId}`
        : `currency:${amount.currencyId}`;
    const existing = out.get(key);
    if (existing) existing.count += amount.count;
    else out.set(key, { ...amount });
  }
  return out;
}

export async function getCurrencies(db: Db | null): Promise<CurrenciesData> {
  if (!db) return EMPTY_CURRENCIES;
  const [currencyRows, offerRows, recipeRows, rateRows] = await Promise.all([
    db.select().from(currencies).orderBy(asc(currencies.name)),
    db
      .select()
      .from(vendorOffers)
      .orderBy(asc(vendorOffers.id))
      .limit(MAX_VENDOR_OFFERS),
    db
      .select()
      .from(exchangeRecipes)
      .orderBy(asc(exchangeRecipes.id))
      .limit(MAX_EXCHANGE_RECIPES),
    db
      .select()
      .from(exchangeRates)
      .orderBy(desc(exchangeRates.recordedAt), desc(exchangeRates.id))
      .limit(10),
  ]);

  const currencyNameById = new Map(
    currencyRows.map((row) => [row.id, row.name]),
  );
  const edges: ConversionGraphEdge[] = [];
  const edgeCounts = { vendor: 0, exchange: 0, tradingPost: 0, merchant: 0 };
  let hasWikiRoutes = false;
  const referencedItemIds = new Set<number>();

  // Coin is copper by definition; gems convert at the selling quote.
  edges.push({
    id: "definition:coin",
    from: currencyNodeId("coin"),
    to: GOLD_NODE_ID,
    inputAmount: rational(1n),
    outputAmount: rational(1n),
    kind: "definition",
    label: "Coin is copper by definition",
  });
  const gemQuote = rateRows.find(
    (row) => row.pair === "gems_to_gold" && row.coinsPerGem > 0,
  );
  if (gemQuote) {
    edges.push({
      id: "exchange:gems_to_gold",
      from: currencyNodeId("gem"),
      to: GOLD_NODE_ID,
      inputAmount: rational(1n),
      outputAmount: rationalFromDecimal(String(gemQuote.coinsPerGem)),
      kind: "exchange",
      label: "Sell gems on the gem exchange",
    });
    edgeCounts.exchange++;
  }

  for (const offer of offerRows) {
    if (
      !offer.currencyId ||
      offer.currencyId === "coin" ||
      offer.costAmount <= 0 ||
      offer.quantity <= 0
    ) {
      continue;
    }
    referencedItemIds.add(offer.itemId);
    if (offer.source === "wiki") hasWikiRoutes = true;
    edges.push({
      id: `vendor-offer:${offer.id}`,
      from: currencyNodeId(offer.currencyId),
      to: itemNodeId(offer.itemId),
      inputAmount: rationalFromInt(offer.costAmount),
      outputAmount: rationalFromInt(offer.quantity),
      kind: "vendor",
      label: offer.vendorName
        ? `Buy from ${offer.vendorName}`
        : "Buy from a vendor",
    });
    edgeCounts.vendor++;
  }

  let skippedExchangeRecipes = 0;
  for (const recipe of recipeRows) {
    const inputs = exchangeAmountSchema.safeParse(recipe.inputs);
    const outputs = exchangeAmountSchema.safeParse(recipe.outputs);
    if (!inputs.success || !outputs.success) {
      skippedExchangeRecipes++;
      continue;
    }
    const inputMap = aggregateAmounts(inputs.data);
    const outputMap = aggregateAmounts(outputs.data);
    const [input] = [...inputMap.values()];
    const [output] = [...outputMap.values()];
    if (
      inputMap.size !== 1 ||
      outputMap.size !== 1 ||
      !input ||
      !output ||
      input.kind !== "currency" ||
      !input.currencyId ||
      input.currencyId === "coin" ||
      (output.kind === "item" && output.itemId === undefined) ||
      (output.kind === "currency" && !output.currencyId) ||
      (output.kind === "currency" && output.currencyId === input.currencyId)
    ) {
      skippedExchangeRecipes++;
      continue;
    }
    if (recipe.source === "wiki") hasWikiRoutes = true;
    if (output.kind === "item") referencedItemIds.add(output.itemId!);
    edges.push({
      id: `exchange-recipe:${recipe.id}`,
      from: currencyNodeId(input.currencyId),
      to:
        output.kind === "item"
          ? itemNodeId(output.itemId!)
          : output.currencyId === "coin"
            ? GOLD_NODE_ID
            : currencyNodeId(output.currencyId!),
      inputAmount: rationalFromDecimal(String(input.count)),
      outputAmount: rationalFromDecimal(String(output.count)),
      kind: "exchange",
      label: recipe.name,
    });
    edgeCounts.exchange++;
  }

  // Item exits to gold, from current prices and vendor values.
  const itemIds = [...referencedItemIds];
  const [itemRows, priceRows] =
    itemIds.length === 0
      ? [[], []]
      : await Promise.all([
          db.select().from(items).where(inArray(items.id, itemIds)),
          db
            .select()
            .from(pricesCurrent)
            .where(inArray(pricesCurrent.itemId, itemIds)),
        ]);
  const itemById = new Map(itemRows.map((row) => [row.id, row]));
  const priceById = new Map(priceRows.map((row) => [row.itemId, row]));
  for (const itemId of itemIds) {
    const item = itemById.get(itemId);
    if (!item) continue;
    const price = priceById.get(itemId);
    if (item.tradable && price?.sellPrice) {
      const sale = tradingPostSaleEdge(itemId, {
        sellPrice: BigInt(price.sellPrice),
      });
      if (sale) {
        edges.push(sale);
        edgeCounts.tradingPost++;
      }
    }
    const merchant = merchantSaleEdge(itemId, item.vendorValue);
    if (merchant) {
      edges.push(merchant);
      edgeCounts.merchant++;
    }
  }

  const paths = bestConversionPaths(edges);
  const outgoingByCurrency = new Map<string, number>();
  for (const edge of edges) {
    if (edge.from.startsWith("currency:")) {
      const id = edge.from.slice("currency:".length);
      outgoingByCurrency.set(id, (outgoingByCurrency.get(id) ?? 0) + 1);
    }
  }

  const nodeLabel = (nodeId: string): string => {
    if (nodeId === GOLD_NODE_ID) return "Gold";
    if (nodeId.startsWith("currency:")) {
      const id = nodeId.slice("currency:".length);
      return currencyNameById.get(id) ?? id;
    }
    if (nodeId.startsWith("item:")) {
      const id = Number(nodeId.slice("item:".length));
      return itemById.get(id)?.name ?? `Item ${id}`;
    }
    return nodeId;
  };
  const nodeItemId = (nodeId: string): number | null =>
    nodeId.startsWith("item:") ? Number(nodeId.slice("item:".length)) : null;
  const currencyIconById = new Map(
    currencyRows.map((row) => [row.id, row.icon]),
  );
  const nodeCurrencyIcon = (nodeId: string): string | null =>
    nodeId.startsWith("currency:")
      ? (currencyIconById.get(nodeId.slice("currency:".length)) ?? null)
      : null;

  const rows: CurrencyConversionRow[] = currencyRows.map((row) => {
    const path = paths.get(currencyNodeId(row.id));
    return {
      currencyId: row.id,
      name: row.name,
      icon: row.icon,
      copperPerUnit:
        path?.valuePerUnit != null ? rationalToNumber(path.valuePerUnit) : null,
      steps: (path?.steps ?? []).map((step) => ({
        kind: step.edge.kind,
        label: step.edge.label ?? step.edge.kind,
        fromLabel: nodeLabel(step.edge.from),
        toLabel: nodeLabel(step.edge.to),
        fromItemId: nodeItemId(step.edge.from),
        toItemId: nodeItemId(step.edge.to),
        fromItemIcon:
          itemById.get(nodeItemId(step.edge.from) ?? -1)?.icon ?? null,
        toItemIcon: itemById.get(nodeItemId(step.edge.to) ?? -1)?.icon ?? null,
        fromItemRarity:
          itemById.get(nodeItemId(step.edge.from) ?? -1)?.rarity ?? null,
        toItemRarity:
          itemById.get(nodeItemId(step.edge.to) ?? -1)?.rarity ?? null,
        fromCurrencyIcon: nodeCurrencyIcon(step.edge.from),
        toCurrencyIcon: nodeCurrencyIcon(step.edge.to),
        inputAmount: rationalToNumber(step.edge.inputAmount),
        outputAmount: rationalToNumber(step.edge.outputAmount),
        amountInPerUnit: rationalToNumber(step.amountInPerUnit),
        amountOutPerUnit: rationalToNumber(step.amountOutPerUnit),
      })),
      outgoingRoutes: outgoingByCurrency.get(row.id) ?? 0,
      limitingCap: path?.limitingCap
        ? {
            maxStartUnits: rationalToNumber(path.limitingCap.maxStartUnits),
            period: path.limitingCap.period ?? null,
            note: path.limitingCap.note ?? null,
          }
        : null,
      hasKnownCap: path?.hasKnownCap ?? false,
    };
  });
  rows.sort((a, b) => {
    if (a.copperPerUnit !== null && b.copperPerUnit !== null) {
      return b.copperPerUnit - a.copperPerUnit || a.name.localeCompare(b.name);
    }
    if (a.copperPerUnit !== null) return -1;
    if (b.copperPerUnit !== null) return 1;
    return a.name.localeCompare(b.name);
  });

  return {
    currencies: rows,
    pricedCount: rows.filter((row) => row.copperPerUnit !== null).length,
    unpricedNames: rows
      .filter((row) => row.copperPerUnit === null)
      .map((row) => row.name),
    edgeCounts,
    skippedExchangeRecipes,
    hasWikiRoutes,
  };
}
