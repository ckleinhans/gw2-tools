import { netProceeds, priceToSell } from "@gw2-tools/core";

/**
 * Pure Wizard's Vault valuation: what one Astral Acclaim buys, in copper.
 *
 * A listing is priced by what its item stack would actually return on
 * the Trading Post: list each unit undercutting the lowest sell listing
 * by 1c (the site's usual sell assumption), take the exact net proceeds
 * after TP fees, and divide by the Astral Acclaim cost. That makes
 * listings comparable on one number — copper per acclaim — regardless
 * of stack size or sticker cost.
 *
 * Listings whose item has no Trading Post sell price are unpriced, not
 * worthless: account-bound rewards (skins, legendary starter kits,
 * ascended gear) and contents-valued items (bags of coins) cannot be
 * sold, so the TP has nothing to say about them. They sort after every
 * priced listing and carry no rank, so the ranking never quietly
 * implies they are the worst buys.
 *
 * No I/O: the server layer feeds listings and `prices_current` rows in.
 */

/** One Astral Reward listing, as the public GW2 API reports it. */
export interface VaultListingInput {
  id: number;
  itemId: number;
  itemCount: number;
  /** Shelf in the vault UI: `Featured`, `Normal`, or `Legacy`. */
  type: string;
  /** Astral Acclaim cost of one purchase. */
  cost: number;
}

/** Trading Post quote for one item, from `prices_current`. */
export interface VaultPriceInput {
  buyPrice: number | null;
  sellPrice: number | null;
}

export type VaultUnpricedReason = "no-trading-post-price" | "invalid-listing";

export interface ValuedVaultListing extends VaultListingInput {
  /** Lowest sell listing per unit, copper; null when unpriced. */
  unitSellPrice: number | null;
  /**
   * Net copper the whole stack returns if listed undercutting by 1c,
   * after TP fees; null when unpriced.
   */
  netValue: number | null;
  /** `netValue / cost`; null when unpriced. Display/sort value. */
  copperPerAcclaim: number | null;
  /** 1-based rank among priced listings; null when unpriced. */
  rank: number | null;
  unpricedReason: VaultUnpricedReason | null;
}

export interface VaultObjectiveInput {
  id: number;
  title: string;
  track: string;
  acclaim: number;
}

export interface VaultObjectiveTrackSummary {
  track: string;
  count: number;
  /** Distinct acclaim rewards in this track, ascending. */
  acclaimRewards: number[];
}

const SHELF_ORDER: Record<string, number> = {
  Featured: 0,
  Normal: 1,
  Legacy: 2,
};

function shelfRank(type: string): number {
  return SHELF_ORDER[type] ?? 3;
}

function valueOne(
  listing: VaultListingInput,
  price: VaultPriceInput | undefined,
): Omit<ValuedVaultListing, "rank"> {
  const base = { ...listing };
  if (
    !Number.isInteger(listing.cost) ||
    listing.cost <= 0 ||
    !Number.isInteger(listing.itemCount) ||
    listing.itemCount <= 0
  ) {
    return {
      ...base,
      unitSellPrice: null,
      netValue: null,
      copperPerAcclaim: null,
      unpricedReason: "invalid-listing",
    };
  }
  const sellPrice =
    price?.sellPrice != null && Number.isSafeInteger(price.sellPrice)
      ? price.sellPrice
      : null;
  const listPrice = priceToSell(
    sellPrice !== null ? { sellPrice: BigInt(sellPrice) } : undefined,
  );
  if (listPrice === null || sellPrice === null) {
    return {
      ...base,
      unitSellPrice: null,
      netValue: null,
      copperPerAcclaim: null,
      unpricedReason: "no-trading-post-price",
    };
  }
  const netValue = Number(netProceeds(listPrice)) * listing.itemCount;
  return {
    ...base,
    unitSellPrice: sellPrice,
    netValue,
    copperPerAcclaim: netValue / listing.cost,
    unpricedReason: null,
  };
}

/**
 * Value and rank listings, best copper per acclaim first.
 *
 * Ordering among priced listings compares the exact fractions
 * `netValue / cost` by cross-multiplication, so float rounding never
 * flips a close pair. Ties break toward the larger total value (more
 * gold moved per purchase), then the cheaper cost, then listing id.
 * Unpriced listings follow, grouped by shelf, then cost, then id.
 */
export function valueVaultListings(
  listings: readonly VaultListingInput[],
  prices: ReadonlyMap<number, VaultPriceInput>,
): ValuedVaultListing[] {
  const valued = listings.map((listing) =>
    valueOne(listing, prices.get(listing.itemId)),
  );
  const priced = valued.filter((row) => row.netValue !== null);
  const unpriced = valued.filter((row) => row.netValue === null);

  priced.sort((a, b) => {
    // Exact fraction comparison: a.net/a.cost vs b.net/b.cost.
    const left = BigInt(a.netValue!) * BigInt(b.cost);
    const right = BigInt(b.netValue!) * BigInt(a.cost);
    if (left !== right) return left > right ? -1 : 1;
    if (a.netValue !== b.netValue) return b.netValue! - a.netValue!;
    if (a.cost !== b.cost) return a.cost - b.cost;
    return a.id - b.id;
  });
  unpriced.sort((a, b) => {
    const shelf = shelfRank(a.type) - shelfRank(b.type);
    if (shelf !== 0) return shelf;
    if (a.cost !== b.cost) return a.cost - b.cost;
    return a.id - b.id;
  });

  return [
    ...priced.map((row, index) => ({ ...row, rank: index + 1 })),
    ...unpriced.map((row) => ({ ...row, rank: null })),
  ];
}

/**
 * Summarize the season's objective pool by track. This is the pool
 * objectives are drawn from, not one account's list: which objectives
 * an account is offered depends on its chosen game modes and owned
 * expansions, so counts here never promise a personal total.
 */
export function summarizeVaultObjectives(
  objectives: readonly VaultObjectiveInput[],
): VaultObjectiveTrackSummary[] {
  const byTrack = new Map<string, { count: number; rewards: Set<number> }>();
  for (const objective of objectives) {
    const entry = byTrack.get(objective.track) ?? {
      count: 0,
      rewards: new Set<number>(),
    };
    entry.count += 1;
    if (Number.isInteger(objective.acclaim) && objective.acclaim > 0) {
      entry.rewards.add(objective.acclaim);
    }
    byTrack.set(objective.track, entry);
  }
  return [...byTrack.entries()]
    .map(([track, entry]) => ({
      track,
      count: entry.count,
      acclaimRewards: [...entry.rewards].sort((a, b) => a - b),
    }))
    .sort((a, b) => a.track.localeCompare(b.track));
}
