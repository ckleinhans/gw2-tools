import { appState, type Db } from "@gw2-tools/db";
import type {
  BulkResult,
  Gw2Build,
  Gw2Currency,
  Gw2Exchange,
  Gw2Item,
  Gw2Price,
  Gw2Recipe,
} from "@gw2-tools/gw2-api";
import { eq, sql } from "drizzle-orm";

import type { Logger } from "./log.js";

/**
 * Structural subset of `Gw2ApiClient` the ingestion jobs use. Jobs depend
 * on this interface (not the concrete class) so tests can pass a fake
 * without network access; the real client satisfies it as-is.
 */
export interface Gw2ApiLike {
  build(): Promise<Gw2Build>;
  itemIds(): Promise<number[]>;
  items(ids: readonly number[]): Promise<BulkResult<Gw2Item>>;
  recipeIds(): Promise<number[]>;
  recipes(ids: readonly number[]): Promise<BulkResult<Gw2Recipe>>;
  priceIds(): Promise<number[]>;
  prices(ids: readonly number[]): Promise<BulkResult<Gw2Price>>;
  currencyIds(): Promise<number[]>;
  currencies(ids: readonly number[]): Promise<BulkResult<Gw2Currency>>;
  coinsToGems(quantity: number): Promise<Gw2Exchange>;
  gemsToCoins(quantity: number): Promise<Gw2Exchange>;
}

/**
 * Structural subset of the gw2treasures client used by `sync-wiki`.
 * Primary source for Mystic Forge recipes and container contents,
 * which the official API does not provide. `null` when no
 * GW2TREASURES_API_KEY is configured; the job then falls back to wiki.
 */
export interface TreasuresLike {
  mysticForgeItemIds(): Promise<number[]>;
  containerItemIds(): Promise<number[]>;
  containerContents(ids: readonly number[]): Promise<{
    items: {
      id: number;
      contents: (
        | { type: "Item"; id: number; quantity: number; chance: string }
        | { type: "Currency"; id: number; min: number; max: number }
      )[];
    }[];
    missingIds: number[];
  }>;
  mysticForgeRecipes(itemId: number): Promise<
    {
      outputItemId: number;
      outputQuantity?: number;
      outputMin?: number;
      outputMax?: number;
      ingredients: { itemId: number; quantity: number }[];
    }[]
  >;
}

/** Pagination progress reported by the wiki SMW client per page. */
export interface WikiAskProgress {
  /** Pages successfully fetched so far. */
  pages: number;
  /** Result entries accumulated so far. */
  rows: number;
  /** Current page size (halves on SMW 503s). */
  pageSize: number;
}

/** Structural subset of the wiki SMW client used by `sync-wiki`. */
export interface WikiLike {
  /** Run one `action=ask` query, following SMW pagination to the end. */
  askAll(
    query: string,
    onProgress?: (progress: WikiAskProgress) => void,
    options?: { pageSize?: number },
  ): Promise<unknown[]>;
}

export interface JobContext {
  db: Db;
  api: Gw2ApiLike;
  wiki: WikiLike;
  treasures: TreasuresLike | null;
  /** Clock, injectable for tests. Defaults to the wall clock. */
  now: () => Date;
  /** Structured JSON logger (src/log.ts); fields are redacted. */
  log: Logger;
}

export interface JobOptions {
  /** Re-fetch everything instead of only what is missing (sync-items). */
  full?: boolean;
  /** sync-build only: run sync-items + sync-recipes when the build changed. */
  triggerOnChange?: boolean;
  /** sync-prices only: run compute-all when a full price cycle completes. */
  triggerComputeOnCycle?: boolean;
  /** sync-wiki only: minimum resolved rows per dataset (see wiki job). */
  wikiMinCounts?: { forge: number; vendor: number; container: number };
}

export interface JobResult {
  rowsProcessed: number;
  details: Record<string, unknown>;
}

export type JobFn = (
  ctx: JobContext,
  options: JobOptions,
) => Promise<JobResult>;

/** Anything that can run queries: the pool DB or a transaction handle. */
export type DbExecutor = Pick<Db, "select" | "insert" | "update" | "delete">;

/** Read one `app_state` value; `undefined` when the key is absent. */
export async function getAppState<T>(
  db: DbExecutor,
  key: string,
): Promise<T | undefined> {
  const rows = await db
    .select({ value: appState.value })
    .from(appState)
    .where(eq(appState.key, key))
    .limit(1);
  return rows[0]?.value as T | undefined;
}

/** Upsert one `app_state` value. */
export async function setAppState(
  db: DbExecutor,
  key: string,
  value: unknown,
  now: Date,
): Promise<void> {
  await db
    .insert(appState)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({
      target: appState.key,
      set: { value: sql`excluded.value`, updatedAt: now },
    });
}

/** Split `values` into consecutive chunks of at most `size`. */
export function chunk<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) {
    out.push(values.slice(i, i + size));
  }
  return out;
}

/** Cap a sample list for `job_runs.details` so rows stay small. */
export function sample<T>(values: readonly T[], max = 20): T[] {
  return values.slice(0, max);
}
