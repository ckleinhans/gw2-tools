import { computedCosts, frontPageRankings, type Db } from "@gw2-tools/db";
import { inArray } from "drizzle-orm";

import { chunk, setAppState, type JobFn } from "../context.js";
import { phaseLogger } from "./pipeline.js";
import { loadCatalog } from "../compute/catalog.js";
import {
  EV_CATEGORIES,
  FRONT_PAGE_CATEGORIES,
  computeDetails,
  computeMetadata,
  materializeComputedCosts,
  materializeEvRankings,
  materializeFrontPageRankings,
  methodCounts,
  prepareCompute,
  type ComputedCostRow,
  type RankingRow,
} from "../compute/materialize.js";

/**
 * Compute jobs: run core math over a catalog snapshot and replace the
 * materialized tables the web tier reads.
 *
 * Every compute job shares one advisory lock (see jobs/index.ts
 * `lockName`), so a manual `compute-costs` can never race the
 * scheduled `compute-all`. Replacement is delete+insert inside one
 * transaction per job: readers see the complete old set until commit,
 * then the complete new set — never a half-written materialization.
 * Re-running with unchanged inputs writes identical rows (modulo
 * `computed_at`), i.e. idempotent.
 */

export interface MaterializationWrite {
  /** Replace all of computed_costs when present. */
  computedCostRows?: readonly ComputedCostRow[];
  /** Ranking categories this write owns (deleted even when empty). */
  rankingCategories?: readonly string[];
  rankingRows?: readonly RankingRow[];
  /** Delete every ranking row (compute-all owns the whole table). */
  replaceAllRankings?: boolean;
  metadataKey: string;
  metadata: Record<string, unknown>;
  computedAt: Date;
}

/**
 * Atomically replace the owned slice of the materialization and its
 * freshness metadata. Exported for the rollback test.
 */
export async function replaceMaterialization(
  db: Db,
  write: MaterializationWrite,
): Promise<void> {
  await db.transaction(async (tx) => {
    if (write.computedCostRows !== undefined) {
      await tx.delete(computedCosts);
      for (const batch of chunk(write.computedCostRows, 500)) {
        if (batch.length > 0) await tx.insert(computedCosts).values([...batch]);
      }
    }
    if (write.rankingCategories !== undefined) {
      if (write.replaceAllRankings) {
        await tx.delete(frontPageRankings);
      } else if (write.rankingCategories.length > 0) {
        await tx
          .delete(frontPageRankings)
          .where(
            inArray(frontPageRankings.category, [...write.rankingCategories]),
          );
      }
      for (const batch of chunk(write.rankingRows ?? [], 500)) {
        if (batch.length > 0) {
          await tx.insert(frontPageRankings).values([...batch]);
        }
      }
    }
    await setAppState(tx, write.metadataKey, write.metadata, write.computedAt);
  });
}

function prefixedCounts(
  prefix: string,
  counts: Record<string, number>,
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(counts).map(([key, value]) => [`${prefix}:${key}`, value]),
  );
}

export type ComputeScope = "costs" | "ev" | "front-page" | "all";

/**
 * One compute scope end to end: snapshot -> prepare (currency values
 * + full solve) -> materialize -> atomic replace of the owned slice.
 * Scopes share the snapshot/prepare machinery; `compute-all` runs
 * every scope from one snapshot in one replace transaction.
 */
const SCOPE_JOB_NAMES: Record<ComputeScope, string> = {
  costs: "compute-costs",
  ev: "compute-salvage",
  "front-page": "compute-front-page",
  all: "compute-all",
};

async function runCompute(
  ctx: Parameters<JobFn>[0],
  scope: ComputeScope,
): Promise<{ rowsProcessed: number; details: Record<string, unknown> }> {
  const progress = phaseLogger(ctx, SCOPE_JOB_NAMES[scope]);
  progress("snapshot-load-start", { scope });
  const snapshot = await loadCatalog(ctx.db, ctx.now(), {
    includeEvData: scope === "ev" || scope === "all",
    includeDeltaHistory: scope === "front-page" || scope === "all",
  });
  progress("snapshot-loaded", {
    items: snapshot.itemIds.length,
    containerDrops: snapshot.containerDrops.length,
    salvageEntries: snapshot.salvageEntries.length,
  });
  const computedAt = ctx.now();
  const prepared = prepareCompute(snapshot, computedAt);
  progress("prepared");

  let costRows: ComputedCostRow[] | undefined;
  let rankingRows: RankingRow[] | undefined;
  let rankingCategories: readonly string[] | undefined;
  const counts: Record<string, number> = {};
  let extraDetails: Record<string, unknown> = {};

  if (scope === "costs" || scope === "all") {
    costRows = materializeComputedCosts(prepared);
    counts.computedCosts = costRows.length;
    counts.feasible = costRows.filter(
      (row) => row.method !== "unavailable",
    ).length;
    counts.unavailable = costRows.filter(
      (row) => row.method === "unavailable",
    ).length;
    Object.assign(counts, prefixedCounts("method", methodCounts(prepared)));
  }
  if (scope !== "costs") {
    const ev =
      scope === "ev" || scope === "all"
        ? materializeEvRankings(prepared)
        : null;
    const frontPage =
      scope === "front-page" || scope === "all"
        ? materializeFrontPageRankings(prepared)
        : null;
    rankingRows = [...(ev?.rows ?? []), ...(frontPage?.rows ?? [])];
    rankingCategories =
      scope === "all"
        ? [...EV_CATEGORIES, ...FRONT_PAGE_CATEGORIES]
        : scope === "ev"
          ? EV_CATEGORIES
          : FRONT_PAGE_CATEGORIES;
    counts.rankings = rankingRows.length;
    for (const category of rankingCategories) {
      counts[`ranking:${category}`] = rankingRows.filter(
        (row) => row.category === category,
      ).length;
    }
    extraDetails = {
      ...(ev ? { evStats: ev.stats } : {}),
      ...(frontPage ? { frontPageStats: frontPage.stats } : {}),
    };
  }

  progress("materialized", { counts });
  progress("write-start", {
    computedCostRows: costRows?.length ?? 0,
    rankingRows: rankingRows?.length ?? 0,
  });
  await replaceMaterialization(ctx.db, {
    ...(costRows !== undefined ? { computedCostRows: costRows } : {}),
    ...(rankingCategories !== undefined
      ? {
          rankingCategories,
          rankingRows: rankingRows ?? [],
          replaceAllRankings: scope === "all",
        }
      : {}),
    metadataKey:
      scope === "all" ? "compute:metadata" : `compute:${scope}:metadata`,
    metadata: computeMetadata(prepared, counts),
    computedAt,
  });
  progress("write-complete");
  return {
    rowsProcessed: (costRows?.length ?? 0) + (rankingRows?.length ?? 0),
    details: { ...computeDetails(prepared, counts), ...extraDetails },
  };
}

/**
 * `compute-costs`: solver over the full catalog -> `computed_costs`
 * (shallow breakdowns; see compute/materialize.ts). Cold start (empty
 * DB / no prices) succeeds with unavailable rows and provisional
 * metadata rather than crashing.
 */
export const computeCosts: JobFn = (ctx) => runCompute(ctx, "costs");

/**
 * `compute-salvage`: salvage/container/forge EV profit rankings ->
 * `front_page_rankings` EV categories (category-scoped replace, so
 * front-page categories are untouched). Empty salvage/container data
 * yields empty categories, not an error.
 */
export const computeSalvage: JobFn = (ctx) => runCompute(ctx, "ev");

/**
 * `compute-front-page`: spread/craft/delta rankings ->
 * `front_page_rankings` front-page categories (category-scoped
 * replace; EV categories untouched).
 */
export const computeFrontPage: JobFn = (ctx) => runCompute(ctx, "front-page");

/**
 * `compute-all`: every scope from one snapshot, replaced in one
 * transaction (computed_costs + all ranking categories + global
 * freshness metadata). This is the scheduled/triggered job; the
 * per-scope jobs exist for manual runs and debugging.
 */
export const computeAll: JobFn = (ctx) => runCompute(ctx, "all");
