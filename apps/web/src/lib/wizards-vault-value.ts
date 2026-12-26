import { netProceeds, priceToSell } from "@gw2-tools/core";

/**
 * Pure Wizard's Vault valuation: what Astral Acclaim buys, in copper.
 *
 * Most listings are priced by what their item stack would return on
 * the Trading Post: list each unit undercutting the lowest sell
 * listing by 1c (the site's usual sell assumption), take the exact
 * net proceeds after TP fees, and divide by the Astral Acclaim cost.
 *
 * Account-bound rewards the TP cannot price get a curated value when
 * one is honest (see the tables below): a bag of coins at face value,
 * a bag of laurels at the laurel conversion value, and gem-store
 * items at their gem price converted at the gem value. Gem-store
 * value is replacement cost, not cash-out: those items cannot be
 * sold back. A Trading Post price, when one exists, wins over the
 * curated value — it is what the item actually returns.
 *
 * Everything valued ranks together by copper per acclaim. The rest
 * (skins, legendary starter kits, ascended gear) is unpriced, not
 * worthless: it sorts after every valued listing and carries no
 * rank, so the ranking never quietly implies it is the worst buy.
 *
 * No I/O: the server layer feeds listings, `prices_current` rows, and
 * currency values in.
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

/**
 * Copper per unit for the currencies curated values convert through,
 * from the wallet conversion graph. Null/absent leaves the listings
 * that need that currency unpriced.
 */
export interface VaultCurrencyValues {
  laurelCopperPerUnit?: number | null;
  gemCopperPerUnit?: number | null;
}

export type VaultValueSource =
  "trading-post" | "face-value" | "currency" | "gem-store";

export type VaultUnpricedReason = "no-value-source" | "invalid-listing";

export interface ValuedVaultListing extends VaultListingInput {
  /** Lowest sell listing per unit, copper; null unless TP-priced. */
  unitSellPrice: number | null;
  /**
   * Copper value of the whole stack: net TP proceeds after fees, or
   * the curated value. May be fractional for currency/gem values.
   * Null when unpriced.
   */
  netValue: number | null;
  /** `netValue / cost`; null when unpriced. Sort value. */
  copperPerAcclaim: number | null;
  /** Gold per 100 acclaim (`copperPerAcclaim / 100`); null unpriced. */
  goldPer100Acclaim: number | null;
  /** How `netValue` was derived; null when unpriced. */
  valueSource: VaultValueSource | null;
  /** Short basis for a curated value, e.g. "30 gems"; null for TP. */
  valueDetail: string | null;
  /** 1-based rank among valued listings; null when unpriced. */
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

/** Bag of Coins: opens into exactly 1 gold. Copper per unit. */
const FACE_VALUE_COPPER: ReadonlyMap<number, number> = new Map([
  [100878, 10_000],
]);

/** Bag of Laurels: opens into 1 laurel. Laurels per unit. */
const LAUREL_VALUE: ReadonlyMap<number, number> = new Map([[68314, 1]]);

/**
 * Gem-store price per unit, in gems. Bundle prices are divided out
 * (Upgrade Extractor is 250 gems for 3). Curated: the gem store is
 * not in the public API, so these are maintained by hand.
 */
const GEM_STORE_GEMS: ReadonlyMap<number, number> = new Map([
  [64737, 30], // Transmutation
  [20349, 250 / 3], // Upgrade Extractor
  [19986, 300], // Black Lion Salvage Kit
  [42877, 150], // Primer
  [8469, 150], // Primer
  [19996, 250], // Revive Orb
  [92209, 300], // Build Template
  [19993, 400], // Bag Slot
  [92206, 500], // Build Storage
  [19980, 125], // Black Lion Key
]);

const SHELF_ORDER: Record<string, number> = {
  Featured: 0,
  Normal: 1,
  Legacy: 2,
};

function shelfRank(type: string): number {
  return SHELF_ORDER[type] ?? 3;
}

function positiveRate(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

/** "30", "83.3", "1" — no trailing zeros. */
function formatAmount(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

type Unranked = Omit<ValuedVaultListing, "rank">;

function unpriced(
  listing: VaultListingInput,
  reason: VaultUnpricedReason,
): Unranked {
  return {
    ...listing,
    unitSellPrice: null,
    netValue: null,
    copperPerAcclaim: null,
    goldPer100Acclaim: null,
    valueSource: null,
    valueDetail: null,
    unpricedReason: reason,
  };
}

function valued(
  listing: VaultListingInput,
  netValue: number,
  valueSource: VaultValueSource,
  valueDetail: string | null,
  unitSellPrice: number | null = null,
): Unranked {
  const copperPerAcclaim = netValue / listing.cost;
  return {
    ...listing,
    unitSellPrice,
    netValue,
    copperPerAcclaim,
    goldPer100Acclaim: copperPerAcclaim / 100,
    valueSource,
    valueDetail,
    unpricedReason: null,
  };
}

function valueOne(
  listing: VaultListingInput,
  price: VaultPriceInput | undefined,
  currencies: VaultCurrencyValues,
): Unranked {
  if (
    !Number.isInteger(listing.cost) ||
    listing.cost <= 0 ||
    !Number.isInteger(listing.itemCount) ||
    listing.itemCount <= 0
  ) {
    return unpriced(listing, "invalid-listing");
  }

  // Trading Post first: a real sell price beats any curated value.
  const sellPrice =
    price?.sellPrice != null && Number.isSafeInteger(price.sellPrice)
      ? price.sellPrice
      : null;
  const listPrice = priceToSell(
    sellPrice !== null ? { sellPrice: BigInt(sellPrice) } : undefined,
  );
  if (listPrice !== null && sellPrice !== null) {
    const netValue = Number(netProceeds(listPrice)) * listing.itemCount;
    return valued(listing, netValue, "trading-post", null, sellPrice);
  }

  const face = FACE_VALUE_COPPER.get(listing.itemId);
  if (face !== undefined) {
    const total = face * listing.itemCount;
    return valued(
      listing,
      total,
      "face-value",
      `${formatAmount(total / 10_000)}g face value`,
    );
  }

  const laurels = LAUREL_VALUE.get(listing.itemId);
  const laurelRate = positiveRate(currencies.laurelCopperPerUnit);
  if (laurels !== undefined && laurelRate !== null) {
    const total = laurels * listing.itemCount;
    return valued(
      listing,
      total * laurelRate,
      "currency",
      `${formatAmount(total)} ${total === 1 ? "laurel" : "laurels"}`,
    );
  }

  const gems = GEM_STORE_GEMS.get(listing.itemId);
  const gemRate = positiveRate(currencies.gemCopperPerUnit);
  if (gems !== undefined && gemRate !== null) {
    const total = gems * listing.itemCount;
    return valued(
      listing,
      total * gemRate,
      "gem-store",
      `${formatAmount(total)} gems`,
    );
  }

  return unpriced(listing, "no-value-source");
}

/**
 * Value and rank listings, best copper per acclaim first, across all
 * value sources.
 *
 * Ordering compares the exact fractions `netValue / cost` by
 * cross-multiplication when both values are integers (TP and
 * face-value rows), so float rounding never flips a close pair;
 * fractional currency/gem values compare as floats. Ties break
 * toward the larger total value (more gold moved per purchase), then
 * the cheaper cost, then listing id. Unpriced listings follow,
 * grouped by shelf, then cost, then id.
 */
export function valueVaultListings(
  listings: readonly VaultListingInput[],
  prices: ReadonlyMap<number, VaultPriceInput>,
  currencies: VaultCurrencyValues = {},
): ValuedVaultListing[] {
  const all = listings.map((listing) =>
    valueOne(listing, prices.get(listing.itemId), currencies),
  );
  const priced = all.filter((row) => row.netValue !== null);
  const rest = all.filter((row) => row.netValue === null);

  priced.sort((a, b) => {
    if (Number.isInteger(a.netValue) && Number.isInteger(b.netValue)) {
      const left = BigInt(a.netValue!) * BigInt(b.cost);
      const right = BigInt(b.netValue!) * BigInt(a.cost);
      if (left !== right) return left > right ? -1 : 1;
    } else if (a.copperPerAcclaim !== b.copperPerAcclaim) {
      return b.copperPerAcclaim! - a.copperPerAcclaim!;
    }
    if (a.netValue !== b.netValue) return b.netValue! - a.netValue!;
    if (a.cost !== b.cost) return a.cost - b.cost;
    return a.id - b.id;
  });
  rest.sort((a, b) => {
    const shelf = shelfRank(a.type) - shelfRank(b.type);
    if (shelf !== 0) return shelf;
    if (a.cost !== b.cost) return a.cost - b.cost;
    return a.id - b.id;
  });

  return [
    ...priced.map((row, index) => ({ ...row, rank: index + 1 })),
    ...rest.map((row) => ({ ...row, rank: null })),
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
