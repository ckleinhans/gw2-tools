/**
 * DTOs for the GW2 API-key account features (Component 9).
 *
 * These shapes cross to the browser; they never contain the user's
 * API key or the session subtoken. The key is used once, server-side,
 * to mint a scoped expiring subtoken held in an httpOnly cookie; see
 * README.md for the full design.
 */

/** Permission scopes this site can use, least-privilege first. */
export const ACCOUNT_SCOPES = [
  "account",
  "inventories",
  "characters",
  "wallet",
  "unlocks",
  "progression",
] as const;
export type AccountScope = (typeof ACCOUNT_SCOPES)[number];

/** Scopes a key should grant for the full feature set. */
export const RECOMMENDED_SCOPES: readonly AccountScope[] = [
  "account",
  "inventories",
  "characters",
  "wallet",
  "unlocks",
];

export interface AccountSessionStatus {
  connected: boolean;
  /** Account display name (e.g. "Example.1234"), when connected. */
  accountName: string | null;
  /** Scopes the session subtoken carries. */
  scopes: AccountScope[];
  /** Recommended scopes the key did not grant (features degraded). */
  missingScopes: AccountScope[];
  /** ISO expiry of the session subtoken, when connected. */
  expiresAt: string | null;
}

export interface WalletEntryDto {
  /** Numeric GW2 currency id. */
  currencyId: number;
  name: string;
  /** Internal slug when this currency is solver-valued, else null. */
  slug: string | null;
  value: number;
}

export interface InventorySummaryDto {
  /** Distinct item ids with count > 0 across all sources. */
  distinctItems: number;
  /** Total item count across all sources. */
  totalItems: number;
  /** Per-source totals; null when the scope for that source is missing. */
  materials: { distinctItems: number; totalItems: number } | null;
  bank: { distinctItems: number; totalItems: number } | null;
  shared: { distinctItems: number; totalItems: number } | null;
  characters: { distinctItems: number; totalItems: number } | null;
}

export interface DisciplineDto {
  discipline: string;
  /** Highest rating across characters. */
  rating: number;
  /** Characters with this discipline, highest rating first. */
  characters: { name: string; rating: number; active: boolean }[];
}

export interface DailyCraftingDto {
  /** Every daily-crafting id, with whether it is done today. */
  entries: { id: string; label: string; done: boolean }[];
  doneCount: number;
  total: number;
}

export interface AccountOverview {
  accountName: string;
  scopes: AccountScope[];
  missingScopes: AccountScope[];
  /** ISO time this overview was fetched from the GW2 API. */
  fetchedAt: string;
  /** Null when the `wallet` scope is missing. */
  wallet: WalletEntryDto[] | null;
  inventory: InventorySummaryDto;
  /** Null when the `characters` scope is missing. */
  disciplines: DisciplineDto[] | null;
  characterNames: string[] | null;
  /** Null when the `unlocks` scope is missing. */
  unlockedRecipeCount: number | null;
  /** Null when the `progression` scope is missing. */
  dailyCrafting: DailyCraftingDto | null;
  /** Sections that failed to load (degraded, not fatal). */
  warnings: string[];
}
