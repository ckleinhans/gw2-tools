import { computedCosts, frontPageRankings, type Db } from "@gw2-tools/db";
import { inArray } from "drizzle-orm";

import { chunk, setAppState, type JobFn } from "../context.js";
import { loadCatalog } from "../compute/catalog.js";
import {
  computeDetails,
  computeMetadata,
  materializeComputedCosts,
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
      if (write.rankingCategories.length > 0) {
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

/**
 * `compute-costs`: solver over the full catalog → `computed_costs`
 * (shallow breakdowns; see compute/materialize.ts). Cold start (empty
 * DB / no prices) succeeds with unavailable rows and provisional
 * metadata rather than crashing.
 */
export const computeCosts: JobFn = async (ctx) => {
  const snapshot = await loadCatalog(ctx.db, ctx.now());
  const computedAt = ctx.now();
  const prepared = prepareCompute(snapshot, computedAt);
  const rows = materializeComputedCosts(prepared);
  const counts = {
    computedCosts: rows.length,
    feasible: rows.filter((row) => row.method !== "unavailable").length,
    unavailable: rows.filter((row) => row.method === "unavailable").length,
    ...prefixedCounts("method", methodCounts(prepared)),
  };
  await replaceMaterialization(ctx.db, {
    computedCostRows: rows,
    metadataKey: "compute:costs:metadata",
    metadata: computeMetadata(prepared, counts),
    computedAt,
  });
  return {
    rowsProcessed: rows.length,
    details: computeDetails(prepared, counts),
  };
};
