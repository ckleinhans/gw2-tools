import {
  copperToNumber,
  mul,
  netProceeds,
  rationalFromInt,
  rationalToNumber,
  roundCopper,
  type Rational,
} from "@gw2-tools/core";

/**
 * Pure valuation math for the account value page.
 *
 * Two item totals are always produced, because they answer different
 * questions:
 * - list value: net proceeds of listing each unit one copper under
 *   the current lowest sell listing, after both trading post fees.
 *   This is the "patient" number; nothing guarantees a sale, and
 *   listing a huge stack at once would move the price.
 * - instant value: net proceeds of selling into the current highest
 *   buy order, after fees. This is the "right now" number, and it
 *   still assumes the buy orders are deep enough for the whole stack.
 *
 * Account/character-bound stacks and items with no trading post
 * price are never valued: they are counted as unpriced instead, so
 * the totals are a floor for tradable wealth, not a claim about what
 * bound gear or materials are "worth". Wallet currencies are valued
 * only where a copper-per-unit rate is known (coin is 1c by
 * definition; the rest are conversion estimates from the compute
 * run), and unpriced currencies are counted the same way.
 *
 * All money is integer copper. This module does no I/O and never
 * sees an API key or subtoken.
 */

export type AccountValueSource = "materials" | "bank" | "shared" | "characters";

export const ACCOUNT_VALUE_SOURCES: readonly AccountValueSource[] = [
  "materials",
  "bank",
  "shared",
  "characters",
];

export const ACCOUNT_VALUE_SOURCE_LABELS: Record<AccountValueSource, string> = {
  materials: "Material storage",
  bank: "Bank",
  shared: "Shared inventory",
  characters: "Character bags",
};

/** One stack from an account endpoint. Binding is "Account"/"Character" when bound. */
export interface ValueStack {
  id: number;
  count: number;
  binding?: string | undefined;
}

/** Catalog + current-price facts for one item, from the database. */
export interface ItemPriceInfo {
  name: string;
  icon: string | null;
  rarity: string | null;
  /** Seen on the trading post; a price row for a non-tradable item is stale. */
  tradable: boolean;
  buyPrice: number | null;
  sellPrice: number | null;
}

export interface SourceValuation {
  source: AccountValueSource;
  /** Net list value of priced stacks in this source, copper. */
  listValue: number;
  /** Net instant-sell value of priced stacks in this source, copper. */
  instantValue: number;
  totalUnits: number;
  distinctItems: number;
  pricedUnits: number;
  /** Units with no usable price, bound units included. */
  unpricedUnits: number;
  /** Distinct items with at least one unpriced unit in this source. */
  unpricedDistinct: number;
  boundUnits: number;
  boundDistinct: number;
}

export interface HoldingValuation {
  id: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  /** Units that were valued (bound units of the same item excluded). */
  count: number;
  /** Bound units of this item, counted as unpriced. */
  boundCount: number;
  /** Net proceeds per unit when listed / sold instantly; null when that side has no quote. */
  listUnit: number | null;
  instantUnit: number | null;
  listValue: number;
  instantValue: number;
  /** Valued units per source. */
  sources: Partial<Record<AccountValueSource, number>>;
}

export interface WalletValuationEntry {
  currencyId: number;
  name: string;
  icon?: string | null | undefined;
  slug: string | null;
  amount: number;
  /** Copper per unit when priced; fractional for cheap currencies. */
  copperPerUnit: number | null;
  /** Rounded copper value; null when the currency is unpriced. */
  value: number | null;
}

export interface AccountValuation {
  sources: SourceValuation[];
  /** Item totals across the sources that were supplied. */
  itemsListValue: number;
  itemsInstantValue: number;
  wallet: WalletValuationEntry[];
  walletValue: number;
  /** Currencies held (amount > 0) with no copper rate. */
  unpricedCurrencies: number;
  /** Items + wallet, under each selling assumption. */
  totalListValue: number;
  totalInstantValue: number;
  /** Largest valued holdings first (list value, instant as tiebreak). */
  topHoldings: HoldingValuation[];
  /** Across all supplied sources. */
  unpricedUnits: number;
  unpricedDistinct: number;
  boundUnits: number;
  boundDistinct: number;
}

export interface AccountValuationInput {
  /** Stacks per source; omit a source that could not be loaded. */
  sources: Partial<Record<AccountValueSource, readonly ValueStack[]>>;
  items: ReadonlyMap<number, ItemPriceInfo>;
  wallet: readonly {
    currencyId: number;
    name: string;
    icon?: string | null | undefined;
    slug: string | null;
    amount: number;
  }[];
  /** Copper per unit by currency slug; coin should be present as 1. */
  currencyValues: ReadonlyMap<string, Rational>;
  topLimit?: number;
}

function isBound(stack: ValueStack): boolean {
  return stack.binding === "Account" || stack.binding === "Character";
}

/**
 * Net per-unit proceeds for an item, or nulls when it cannot be
 * priced. A non-tradable item is unpriced even if a stale price row
 * exists (same rule as the compute catalog).
 */
function unitValues(info: ItemPriceInfo | undefined): {
  listUnit: number | null;
  instantUnit: number | null;
} {
  if (!info || !info.tradable) return { listUnit: null, instantUnit: null };
  const listUnit =
    info.sellPrice !== null && info.sellPrice > 0
      ? Number(netProceeds(BigInt(Math.max(1, info.sellPrice - 1))))
      : null;
  const instantUnit =
    info.buyPrice !== null && info.buyPrice > 0
      ? Number(netProceeds(BigInt(info.buyPrice)))
      : null;
  return { listUnit, instantUnit };
}

export function valueAccount(input: AccountValuationInput): AccountValuation {
  const topLimit = input.topLimit ?? 25;
  const sources: SourceValuation[] = [];
  const holdings = new Map<number, HoldingValuation>();
  const unpricedIds = new Set<number>();
  const boundIds = new Set<number>();
  let itemsListValue = 0;
  let itemsInstantValue = 0;
  let unpricedUnits = 0;
  let boundUnits = 0;

  for (const source of ACCOUNT_VALUE_SOURCES) {
    const stacks = input.sources[source];
    if (stacks === undefined) continue;
    const valuation: SourceValuation = {
      source,
      listValue: 0,
      instantValue: 0,
      totalUnits: 0,
      distinctItems: 0,
      pricedUnits: 0,
      unpricedUnits: 0,
      unpricedDistinct: 0,
      boundUnits: 0,
      boundDistinct: 0,
    };
    const distinct = new Set<number>();
    const sourceUnpriced = new Set<number>();
    const sourceBound = new Set<number>();

    for (const stack of stacks) {
      if (stack.count <= 0) continue;
      distinct.add(stack.id);
      valuation.totalUnits += stack.count;
      const info = input.items.get(stack.id);
      const bound = isBound(stack);
      const { listUnit, instantUnit } = bound
        ? { listUnit: null, instantUnit: null }
        : unitValues(info);

      if (bound) {
        valuation.boundUnits += stack.count;
        sourceBound.add(stack.id);
        boundUnits += stack.count;
        boundIds.add(stack.id);
      }

      if (listUnit === null && instantUnit === null) {
        valuation.unpricedUnits += stack.count;
        sourceUnpriced.add(stack.id);
        unpricedUnits += stack.count;
        unpricedIds.add(stack.id);
        if (bound && info) {
          // Keep bound units visible on the holding row when the same
          // item also has valued units elsewhere.
          const holding = holdings.get(stack.id);
          if (holding) holding.boundCount += stack.count;
          else {
            holdings.set(stack.id, {
              id: stack.id,
              name: info.name,
              icon: info.icon,
              rarity: info.rarity,
              count: 0,
              boundCount: stack.count,
              listUnit: null,
              instantUnit: null,
              listValue: 0,
              instantValue: 0,
              sources: {},
            });
          }
        }
        continue;
      }

      valuation.pricedUnits += stack.count;
      const listValue = (listUnit ?? 0) * stack.count;
      const instantValue = (instantUnit ?? 0) * stack.count;
      valuation.listValue += listValue;
      valuation.instantValue += instantValue;

      const holding = holdings.get(stack.id) ?? {
        id: stack.id,
        name: info?.name ?? `Item ${stack.id}`,
        icon: info?.icon ?? null,
        rarity: info?.rarity ?? null,
        count: 0,
        boundCount: 0,
        listUnit,
        instantUnit,
        listValue: 0,
        instantValue: 0,
        sources: {},
      };
      holding.count += stack.count;
      holding.listUnit = listUnit;
      holding.instantUnit = instantUnit;
      holding.listValue += listValue;
      holding.instantValue += instantValue;
      holding.sources[source] = (holding.sources[source] ?? 0) + stack.count;
      holdings.set(stack.id, holding);
    }

    valuation.distinctItems = distinct.size;
    valuation.unpricedDistinct = sourceUnpriced.size;
    valuation.boundDistinct = sourceBound.size;
    sources.push(valuation);
    itemsListValue += valuation.listValue;
    itemsInstantValue += valuation.instantValue;
  }

  const wallet: WalletValuationEntry[] = [];
  let walletValue = 0;
  let unpricedCurrencies = 0;
  for (const entry of input.wallet) {
    const rate =
      entry.slug === null ? undefined : input.currencyValues.get(entry.slug);
    if (rate === undefined) {
      if (entry.amount > 0) unpricedCurrencies += 1;
      wallet.push({ ...entry, copperPerUnit: null, value: null });
      continue;
    }
    const value = copperToNumber(
      roundCopper(mul(rate, rationalFromInt(entry.amount))),
    );
    walletValue += value;
    wallet.push({
      ...entry,
      copperPerUnit: rationalToNumber(rate),
      value,
    });
  }
  // Largest wallet lines first; unpriced currencies sink to the bottom.
  wallet.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));

  const topHoldings = [...holdings.values()]
    .filter((holding) => holding.count > 0)
    .sort(
      (a, b) =>
        b.listValue - a.listValue ||
        b.instantValue - a.instantValue ||
        a.id - b.id,
    )
    .slice(0, topLimit);

  return {
    sources,
    itemsListValue,
    itemsInstantValue,
    wallet,
    walletValue,
    unpricedCurrencies,
    totalListValue: itemsListValue + walletValue,
    totalInstantValue: itemsInstantValue + walletValue,
    topHoldings,
    unpricedUnits,
    unpricedDistinct: unpricedIds.size,
    boundUnits,
    boundDistinct: boundIds.size,
  };
}
