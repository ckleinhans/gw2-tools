import { sql } from "drizzle-orm";

import type { JobContext, JobFn } from "../context.js";
import { phaseLogger } from "./pipeline.js";

const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * Price-history retention: hourly buckets for
 * 7 days, daily for 1 year, weekly thereafter.
 *
 * Each tier transition aggregates the finer rows in a bucket — last
 * price in the bucket, max quantities — upserts the coarser row, then
 * deletes the finer rows. All in one transaction, and idempotent:
 * re-running finds nothing left to move. A bucket straddling the
 * cutoff is aggregated from the rows old enough to move; when the
 * remainder ages out it re-aggregates over the existing coarser row
 * (prices from the newer remainder, quantities kept at the max), so
 * no data is lost at the seam.
 *
 * Also prunes `job_runs` older than 90 days.
 */
export const downsampleHistory: JobFn = async (ctx) => {
  const now = ctx.now();
  const hourlyCutoff = new Date(now.getTime() - 7 * DAY_MS);
  const dailyCutoff = new Date(now.getTime() - 365 * DAY_MS);
  const jobRunsCutoff = new Date(now.getTime() - 90 * DAY_MS);

  const progress = phaseLogger(ctx, "downsample-history");
  progress("start", {
    hourlyCutoff: hourlyCutoff.toISOString(),
    dailyCutoff: dailyCutoff.toISOString(),
  });
  const counts = await ctx.db.transaction(async (tx) => {
    progress("tier-start", { from: "hourly", to: "daily" });
    const hourlyMoved = await moveTier(
      tx,
      "hourly",
      "daily",
      "day",
      hourlyCutoff,
    );
    progress("tier-complete", {
      from: "hourly",
      to: "daily",
      moved: hourlyMoved,
    });
    progress("tier-start", { from: "daily", to: "weekly" });
    const dailyMoved = await moveTier(
      tx,
      "daily",
      "weekly",
      "week",
      dailyCutoff,
    );
    progress("tier-complete", {
      from: "daily",
      to: "weekly",
      moved: dailyMoved,
    });
    progress("prune-start");
    const pruned = await countAndDelete(
      tx,
      sql`SELECT count(*)::int AS n FROM job_runs
          WHERE started_at < ${jobRunsCutoff.toISOString()}::timestamptz`,
      sql`DELETE FROM job_runs
          WHERE started_at < ${jobRunsCutoff.toISOString()}::timestamptz`,
    );
    return { hourlyMoved, dailyMoved, prunedJobRuns: pruned };
  });
  progress("write-complete", { ...counts });

  return {
    rowsProcessed:
      counts.hourlyMoved + counts.dailyMoved + counts.prunedJobRuns,
    details: {
      ...counts,
      hourlyCutoff: hourlyCutoff.toISOString(),
      dailyCutoff: dailyCutoff.toISOString(),
      jobRunsCutoff: jobRunsCutoff.toISOString(),
    },
  };
};

type Tx = Parameters<Parameters<JobContext["db"]["transaction"]>[0]>[0];

/**
 * Aggregate `fromResolution` rows older than `cutoff` into
 * `toResolution` buckets (`date_trunc(unit, bucket_start)`, UTC —
 * week buckets start Monday), then delete the finer rows.
 * Returns how many finer rows were moved.
 */
async function moveTier(
  tx: Tx,
  fromResolution: string,
  toResolution: string,
  unit: "day" | "week",
  cutoff: Date,
): Promise<number> {
  const cutoffIso = cutoff.toISOString();
  const moved = await countRows(
    tx,
    sql`SELECT count(*)::int AS n FROM price_history
        WHERE resolution = ${fromResolution}
          AND bucket_start < ${cutoffIso}::timestamptz`,
  );
  if (moved === 0) return 0;

  await tx.execute(sql`
    WITH finer AS (
      SELECT * FROM price_history
      WHERE resolution = ${fromResolution}
        AND bucket_start < ${cutoffIso}::timestamptz
    ),
    last_in_bucket AS (
      SELECT DISTINCT ON (item_id, (date_trunc('${sql.raw(unit)}', bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'))
        item_id,
        (date_trunc('${sql.raw(unit)}', bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS bucket_start,
        buy_price,
        sell_price
      FROM finer
      ORDER BY item_id, (date_trunc('${sql.raw(unit)}', bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), finer.bucket_start DESC
    ),
    max_quantities AS (
      SELECT
        item_id,
        (date_trunc('${sql.raw(unit)}', bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS bucket_start,
        max(buy_quantity) AS buy_quantity,
        max(sell_quantity) AS sell_quantity
      FROM finer
      GROUP BY item_id, (date_trunc('${sql.raw(unit)}', bucket_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
    )
    INSERT INTO price_history
      (item_id, resolution, bucket_start,
       buy_price, sell_price, buy_quantity, sell_quantity)
    SELECT
      l.item_id, ${toResolution}, l.bucket_start,
      l.buy_price, l.sell_price, q.buy_quantity, q.sell_quantity
    FROM last_in_bucket l
    JOIN max_quantities q
      ON q.item_id = l.item_id AND q.bucket_start = l.bucket_start
    ON CONFLICT (item_id, resolution, bucket_start) DO UPDATE SET
      buy_price = excluded.buy_price,
      sell_price = excluded.sell_price,
      buy_quantity = nullif(greatest(
        coalesce(price_history.buy_quantity, 0),
        coalesce(excluded.buy_quantity, 0)
      ), 0),
      sell_quantity = nullif(greatest(
        coalesce(price_history.sell_quantity, 0),
        coalesce(excluded.sell_quantity, 0)
      ), 0)
  `);
  await tx.execute(sql`
    DELETE FROM price_history
    WHERE resolution = ${fromResolution}
      AND bucket_start < ${cutoffIso}::timestamptz
  `);
  return moved;
}

async function countRows(
  tx: Tx,
  query: ReturnType<typeof sql>,
): Promise<number> {
  const result = (await tx.execute(query)) as { rows: { n: number }[] };
  return result.rows[0]?.n ?? 0;
}

async function countAndDelete(
  tx: Tx,
  countQuery: ReturnType<typeof sql>,
  deleteQuery: ReturnType<typeof sql>,
): Promise<number> {
  const n = await countRows(tx, countQuery);
  if (n > 0) await tx.execute(deleteQuery);
  return n;
}
