import { items, pricesCurrent, type Db } from "@gw2-tools/db";
import { Gw2ApiClient } from "@gw2-tools/gw2-api";
import { inArray } from "drizzle-orm";

import {
  summarizeVaultObjectives,
  valueVaultListings,
  type ValuedVaultListing,
  type VaultCurrencyValues,
  type VaultObjectiveTrackSummary,
  type VaultPriceInput,
} from "@/lib/wizards-vault-value";
import { getCurrencies } from "@/server/currencies";
import { errorFields, logEvent } from "@/server/log";

/**
 * Wizard's Vault value page data: the current season's Astral Rewards
 * from the public GW2 API, valued against Trading Post prices from
 * `prices_current`, plus curated values for account-bound rewards
 * (face value, laurel and gem-store conversions; see
 * lib/wizards-vault-value). Laurel/gem rates come from the wallet
 * conversion graph (`getCurrencies`). No account or API key is
 * involved — the season, listings, and objectives endpoints are
 * public.
 *
 * Degradation is per-source, never a 500:
 * - API down: `apiAvailable: false` and no rows (the page explains and
 *   asks the reader to retry; stale season data would mislead).
 * - Database down/absent: listings still render, named via the API's
 *   item endpoint when possible; only face-value rows stay priced and
 *   `pricesAvailable: false` says why.
 * - Currency graph failing alone leaves laurel/gem-store rows
 *   unpriced; Trading Post and face-value rows still rank.
 * - Objectives failing alone only empties the objectives summary.
 *
 * Results are cached in-process for 15 minutes (the API itself caches
 * these endpoints for an hour), so page views do not each spend rate
 * limit. Nothing here writes.
 */

export interface WizardsVaultRow extends ValuedVaultListing {
  itemName: string;
  itemIcon: string | null;
  itemRarity: string | null;
}

export interface WizardsVaultData {
  season: { title: string; start: string; end: string } | null;
  rows: WizardsVaultRow[];
  objectives: VaultObjectiveTrackSummary[];
  /** False when the GW2 API could not be reached at all. */
  apiAvailable: boolean;
  /** False when prices could not be read; only face-value rows price. */
  pricesAvailable: boolean;
  /** When this snapshot was assembled (ISO). */
  fetchedAt: string;
}

/** The slice of the API client this module uses (injectable in tests). */
export type WizardsVaultClient = Pick<
  Gw2ApiClient,
  "wizardsVault" | "wizardsVaultListings" | "wizardsVaultObjectives" | "items"
>;

export interface WizardsVaultDeps {
  client?: WizardsVaultClient;
  now?: () => number;
}

const CACHE_TTL_MS = 15 * 60 * 1000;

const globalStore = globalThis as typeof globalThis & {
  __gw2VaultClient?: Gw2ApiClient;
  __gw2VaultCache?: { expiresAt: number; data: WizardsVaultData } | undefined;
};

function defaultClient(): Gw2ApiClient {
  // One client process-wide so its rate-limit bucket is shared.
  globalStore.__gw2VaultClient ??= new Gw2ApiClient();
  return globalStore.__gw2VaultClient;
}

/** Test hook: drop the cached snapshot. */
export function resetWizardsVaultCache(): void {
  globalStore.__gw2VaultCache = undefined;
}

export async function getWizardsVault(
  db: Db | null,
  deps: WizardsVaultDeps = {},
): Promise<WizardsVaultData> {
  const now = deps.now ?? Date.now;
  // Injected clients (tests) bypass the cache; production shares it.
  if (!deps.client) {
    const cached = globalStore.__gw2VaultCache;
    if (cached && cached.expiresAt > now()) return cached.data;
  }
  const data = await loadWizardsVault(db, deps.client ?? defaultClient(), now);
  if (!deps.client && data.apiAvailable) {
    globalStore.__gw2VaultCache = { expiresAt: now() + CACHE_TTL_MS, data };
  }
  return data;
}

async function loadWizardsVault(
  db: Db | null,
  client: WizardsVaultClient,
  now: () => number,
): Promise<WizardsVaultData> {
  const fetchedAt = new Date(now()).toISOString();

  let season;
  let listings;
  try {
    season = await client.wizardsVault();
    listings = (await client.wizardsVaultListings(season.listings)).items;
  } catch (error) {
    logEvent("error", "wizards vault api failed", errorFields(error));
    return {
      season: null,
      rows: [],
      objectives: [],
      apiAvailable: false,
      pricesAvailable: false,
      fetchedAt,
    };
  }

  // Objectives only feed a summary section; their failure must not
  // take the reward table down with it.
  let objectives: VaultObjectiveTrackSummary[] = [];
  try {
    const result = await client.wizardsVaultObjectives(season.objectives);
    objectives = summarizeVaultObjectives(result.items);
  } catch (error) {
    logEvent("warn", "wizards vault objectives failed", errorFields(error));
  }

  const itemIds = [...new Set(listings.map((listing) => listing.item_id))];
  const names = new Map<
    number,
    { name: string; icon: string | null; rarity: string | null }
  >();
  const prices = new Map<number, VaultPriceInput>();
  let currencyValues: VaultCurrencyValues = {};
  let pricesAvailable = db !== null;
  if (db) {
    try {
      const wallet = await getCurrencies(db);
      const byId = new Map(
        wallet.currencies.map((row) => [row.currencyId, row.copperPerUnit]),
      );
      currencyValues = {
        laurelCopperPerUnit: byId.get("laurel") ?? null,
        gemCopperPerUnit: byId.get("gem") ?? null,
      };
    } catch (error) {
      logEvent("warn", "wizards vault currencies failed", errorFields(error));
    }
  }
  if (db && itemIds.length > 0) {
    try {
      const [itemRows, priceRows] = await Promise.all([
        db
          .select({
            id: items.id,
            name: items.name,
            icon: items.icon,
            rarity: items.rarity,
          })
          .from(items)
          .where(inArray(items.id, itemIds)),
        db
          .select({
            itemId: pricesCurrent.itemId,
            buyPrice: pricesCurrent.buyPrice,
            sellPrice: pricesCurrent.sellPrice,
          })
          .from(pricesCurrent)
          .where(inArray(pricesCurrent.itemId, itemIds)),
      ]);
      for (const row of itemRows) {
        names.set(row.id, {
          name: row.name,
          icon: row.icon,
          rarity: row.rarity,
        });
      }
      for (const row of priceRows) {
        prices.set(row.itemId, {
          buyPrice: row.buyPrice,
          sellPrice: row.sellPrice,
        });
      }
    } catch (error) {
      logEvent("error", "wizards vault db failed", errorFields(error));
      pricesAvailable = false;
    }
  }

  // Items the catalog has not ingested yet (a fresh season) still get
  // real names from the API; they stay unpriced until prices land.
  const unnamed = itemIds.filter((id) => !names.has(id));
  if (unnamed.length > 0) {
    try {
      const { items: apiItems } = await client.items(unnamed);
      for (const item of apiItems) {
        names.set(item.id, {
          name: item.name,
          icon: item.icon ?? null,
          rarity: item.rarity,
        });
      }
    } catch (error) {
      logEvent("warn", "wizards vault item names failed", errorFields(error));
    }
  }

  const valued = valueVaultListings(
    listings.map((listing) => ({
      id: listing.id,
      itemId: listing.item_id,
      itemCount: listing.item_count,
      type: listing.type,
      cost: listing.cost,
    })),
    prices,
    currencyValues,
  );
  const rows = valued.map((row) => {
    const item = names.get(row.itemId);
    return {
      ...row,
      itemName: item?.name ?? `Item ${row.itemId}`,
      itemIcon: item?.icon ?? null,
      itemRarity: item?.rarity ?? null,
    };
  });

  return {
    season: { title: season.title, start: season.start, end: season.end },
    rows,
    objectives,
    apiAvailable: true,
    pricesAvailable,
    fetchedAt,
  };
}
