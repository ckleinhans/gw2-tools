import {
  estimateVelocity,
  type VelocityConfidence,
} from "../../../../packages/core/src/velocity.js";
import { priceHistory, type Db } from "@gw2-tools/db";
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";

/**
 * Velocity table data: estimated units sold/bought per day, derived
 * from hourly `price_history` quantity snapshots (see core velocity.ts
 * for the estimator and its limits — declines in listed quantity are
 * a proxy for sales, not sales themselves).
 *
 * Two passes, because running the estimator over every tradable item's
 * week of hourly buckets in JS on each page load would be wasteful:
 * 1. SQL ranks candidate items by gross counted decline (lag() over
 *    each item's buckets, gaps over 3 hours excluded to match the
 *    estimator's default gap rule at hourly spacing), name-filtered
 *    first when searching, and keeps the top CANDIDATE_LIMIT.
 * 2. Those items' buckets are loaded and run through the core
 *    estimator; sorting, filtering, and pagination happen over the
 *    estimated rows. Totals therefore describe the candidate pool,
 *    not the whole catalog — the page says so.
 *
 * The core estimator is imported by path rather than through the
 * package index, keeping this change disjoint from other work that
 * touches the index.
 *
 * A null db, an empty history, or history too thin for the estimator's
 * minimums all yield an empty page with the history span attached, so
 * the UI can explain which kind of empty it is.
 */

export const VELOCITY_CANDIDATE_LIMIT = 300;

export type VelocityWindowDays = 1 | 3 | 7;
export type VelocitySort = "total" | "sold" | "bought" | "spread" | "name";
export type VelocityMinConfidence = "any" | "low" | "medium" | "high";

export interface VelocityParams {
  q: string;
  windowDays: VelocityWindowDays;
  sort: VelocitySort;
  minTotalPerDay?: number;
  minConfidence?: VelocityMinConfidence;
  limit: number;
  offset: number;
  /** Test hook; defaults to the current time. */
  now?: Date;
}

export interface VelocityRow {
  itemId: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  /** Estimated units sold per day (sell-listing declines). */
  soldPerDay: number;
  /** Estimated units bought per day (buy-order declines). */
  boughtPerDay: number;
  totalPerDay: number;
  confidence: VelocityConfidence;
  sampleCount: number;
  spanHours: number;
  coverage: number;
  /** Current sell-listing quantity (supply) and buy-order quantity. */
  supply: number | null;
  demand: number | null;
  buyPrice: number | null;
  sellPrice: number | null;
  /** sellPrice - buyPrice, copper; null when a side is unpriced. */
  spread: number | null;
  /** spread / buyPrice; null when unpriced or buyPrice is 0. */
  spreadFraction: number | null;
  /** Supply divided by estimated sales rate; null when either is 0. */
  daysOfSupply: number | null;
}

export interface VelocityPage {
  rows: VelocityRow[];
  total: number;
  limit: number;
  offset: number;
  windowDays: VelocityWindowDays;
  /** Items that entered estimation (<= VELOCITY_CANDIDATE_LIMIT). */
  candidatesConsidered: number;
  /** True when more items had declines than the pool holds. */
  candidatesCapped: boolean;
  /** Candidates dropped because their history was too thin to rate. */
  thinCandidates: number;
  /** Hourly-history span inside the window, for the empty state. */
  historyEarliestAt: string | null;
  historyLatestAt: string | null;
}

const CONFIDENCE_RANK: Record<VelocityConfidence, number> = {
  insufficient: 0,
  low: 1,
  medium: 2,
  high: 3,
};

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

interface CandidateSqlRow extends Record<string, unknown> {
  item_id: number;
  samples: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  buy_price: number | null;
  sell_price: number | null;
  buy_quantity: number | null;
  sell_quantity: number | null;
}

interface HistorySpanRow extends Record<string, unknown> {
  earliest_epoch: number | null;
  latest_epoch: number | null;
}

function emptyPage(params: VelocityParams): VelocityPage {
  return {
    rows: [],
    total: 0,
    limit: params.limit,
    offset: params.offset,
    windowDays: params.windowDays,
    candidatesConsidered: 0,
    candidatesCapped: false,
    thinCandidates: 0,
    historyEarliestAt: null,
    historyLatestAt: null,
  };
}

export async function listVelocity(
  db: Db | null,
  params: VelocityParams,
): Promise<VelocityPage> {
  if (!db) return emptyPage(params);
  const now = params.now ?? new Date();
  const since = new Date(now.getTime() - params.windowDays * 24 * 3_600_000);
  const q = params.q.trim().toLowerCase();
  const nameClause =
    q === ""
      ? sql`true`
      : sql`(lower(i.name) like ${`%${escapeLike(q)}%`} escape '\\'
             or lower(i.name) % ${q})`;

  const [spanResult, candidateResult] = await Promise.all([
    db.execute<HistorySpanRow>(sql`
      select extract(epoch from min(bucket_start))::float8 as earliest_epoch,
             extract(epoch from max(bucket_start))::float8 as latest_epoch
      from price_history
      where resolution = 'hourly' and bucket_start >= ${since.toISOString()}::timestamptz
    `),
    db.execute<CandidateSqlRow>(sql`
      with ordered as (
        select h.item_id, h.bucket_start,
               coalesce(h.buy_quantity, 0) as buy_qty,
               coalesce(h.sell_quantity, 0) as sell_qty,
               lag(coalesce(h.buy_quantity, 0)) over w as prev_buy_qty,
               lag(coalesce(h.sell_quantity, 0)) over w as prev_sell_qty,
               lag(h.bucket_start) over w as prev_at
        from price_history h
        join items i on i.id = h.item_id
        where h.resolution = 'hourly'
          and h.bucket_start >= ${since.toISOString()}::timestamptz
          and i.tradable
          and ${nameClause}
        window w as (partition by h.item_id order by h.bucket_start)
      ),
      declines as (
        select item_id,
               count(*)::int as samples,
               sum(case
                     when prev_at is not null
                      and bucket_start - prev_at <= interval '3 hours'
                     then greatest(prev_sell_qty - sell_qty, 0)
                     else 0
                   end) as sell_decline,
               sum(case
                     when prev_at is not null
                      and bucket_start - prev_at <= interval '3 hours'
                     then greatest(prev_buy_qty - buy_qty, 0)
                     else 0
                   end) as buy_decline
        from ordered
        group by item_id
        having count(*) >= 4
      )
      select d.item_id, d.samples,
             i.name, i.icon, i.rarity,
             p.buy_price::float8 as buy_price,
             p.sell_price::float8 as sell_price,
             p.buy_quantity::float8 as buy_quantity,
             p.sell_quantity::float8 as sell_quantity
      from declines d
      join items i on i.id = d.item_id
      left join prices_current p on p.item_id = d.item_id
      order by (d.sell_decline + d.buy_decline) desc, d.item_id asc
      limit ${VELOCITY_CANDIDATE_LIMIT + 1}
    `),
  ]);

  const span = spanResult.rows[0];
  const historyEarliestAt =
    span?.earliest_epoch != null
      ? new Date(span.earliest_epoch * 1000).toISOString()
      : null;
  const historyLatestAt =
    span?.latest_epoch != null
      ? new Date(span.latest_epoch * 1000).toISOString()
      : null;

  const candidatesCapped =
    candidateResult.rows.length > VELOCITY_CANDIDATE_LIMIT;
  const candidates = candidateResult.rows.slice(0, VELOCITY_CANDIDATE_LIMIT);
  if (candidates.length === 0) {
    return {
      ...emptyPage(params),
      candidatesCapped,
      historyEarliestAt,
      historyLatestAt,
    };
  }

  const bucketRows = await db
    .select({
      itemId: priceHistory.itemId,
      bucketStart: priceHistory.bucketStart,
      buyQuantity: priceHistory.buyQuantity,
      sellQuantity: priceHistory.sellQuantity,
    })
    .from(priceHistory)
    .where(
      and(
        eq(priceHistory.resolution, "hourly"),
        gte(priceHistory.bucketStart, since),
        inArray(
          priceHistory.itemId,
          candidates.map((c) => c.item_id),
        ),
      ),
    )
    .orderBy(asc(priceHistory.itemId), asc(priceHistory.bucketStart));

  const bucketsByItem = new Map<
    number,
    Array<{
      at: Date;
      buyQuantity: number | null;
      sellQuantity: number | null;
    }>
  >();
  for (const row of bucketRows) {
    const list = bucketsByItem.get(row.itemId) ?? [];
    list.push({
      at: row.bucketStart,
      buyQuantity: row.buyQuantity,
      sellQuantity: row.sellQuantity,
    });
    bucketsByItem.set(row.itemId, list);
  }

  let thinCandidates = 0;
  const estimated: VelocityRow[] = [];
  for (const candidate of candidates) {
    const estimate = estimateVelocity(
      bucketsByItem.get(candidate.item_id) ?? [],
    );
    if (
      estimate.soldPerDay === null ||
      estimate.boughtPerDay === null ||
      estimate.totalPerDay === null
    ) {
      thinCandidates++;
      continue;
    }
    const spread =
      candidate.buy_price !== null && candidate.sell_price !== null
        ? candidate.sell_price - candidate.buy_price
        : null;
    estimated.push({
      itemId: candidate.item_id,
      name: candidate.name,
      icon: candidate.icon,
      rarity: candidate.rarity,
      soldPerDay: estimate.soldPerDay,
      boughtPerDay: estimate.boughtPerDay,
      totalPerDay: estimate.totalPerDay,
      confidence: estimate.confidence,
      sampleCount: estimate.sampleCount,
      spanHours: estimate.spanHours,
      coverage: estimate.coverage,
      supply: candidate.sell_quantity,
      demand: candidate.buy_quantity,
      buyPrice: candidate.buy_price,
      sellPrice: candidate.sell_price,
      spread,
      spreadFraction:
        spread !== null &&
        candidate.buy_price !== null &&
        candidate.buy_price > 0
          ? spread / candidate.buy_price
          : null,
      daysOfSupply:
        candidate.sell_quantity !== null && estimate.soldPerDay > 0
          ? candidate.sell_quantity / estimate.soldPerDay
          : null,
    });
  }

  const minRank =
    params.minConfidence && params.minConfidence !== "any"
      ? CONFIDENCE_RANK[params.minConfidence]
      : 0;
  const filtered = estimated.filter(
    (row) =>
      (params.minTotalPerDay === undefined ||
        row.totalPerDay >= params.minTotalPerDay) &&
      CONFIDENCE_RANK[row.confidence] >= minRank,
  );

  const byName = (a: VelocityRow, b: VelocityRow) =>
    a.name.localeCompare(b.name) || a.itemId - b.itemId;
  filtered.sort((a, b) => {
    switch (params.sort) {
      case "sold":
        return b.soldPerDay - a.soldPerDay || byName(a, b);
      case "bought":
        return b.boughtPerDay - a.boughtPerDay || byName(a, b);
      case "spread":
        return (
          (b.spread ?? Number.NEGATIVE_INFINITY) -
            (a.spread ?? Number.NEGATIVE_INFINITY) || byName(a, b)
        );
      case "name":
        return byName(a, b);
      default:
        return b.totalPerDay - a.totalPerDay || byName(a, b);
    }
  });

  return {
    rows: filtered.slice(params.offset, params.offset + params.limit),
    total: filtered.length,
    limit: params.limit,
    offset: params.offset,
    windowDays: params.windowDays,
    candidatesConsidered: candidates.length,
    candidatesCapped,
    thinCandidates,
    historyEarliestAt,
    historyLatestAt,
  };
}

export interface ItemVelocity {
  soldPerDay: number | null;
  boughtPerDay: number | null;
  totalPerDay: number | null;
  confidence: VelocityConfidence;
  spanHours: number;
}

/** Single-item velocity estimate over the last 3 days of hourly buckets. */
export async function velocityForItem(
  db: Db | null,
  itemId: number,
  now = new Date(),
): Promise<ItemVelocity | null> {
  if (!db) return null;
  const since = new Date(now.getTime() - 3 * 24 * 3_600_000);
  const rows = await db
    .select({
      bucketStart: priceHistory.bucketStart,
      buyQuantity: priceHistory.buyQuantity,
      sellQuantity: priceHistory.sellQuantity,
    })
    .from(priceHistory)
    .where(
      and(
        eq(priceHistory.resolution, "hourly"),
        eq(priceHistory.itemId, itemId),
        gte(priceHistory.bucketStart, since),
      ),
    )
    .orderBy(asc(priceHistory.bucketStart));
  if (rows.length === 0) return null;
  const estimate = estimateVelocity(
    rows.map((row) => ({
      at: row.bucketStart,
      buyQuantity: row.buyQuantity,
      sellQuantity: row.sellQuantity,
    })),
  );
  return {
    soldPerDay: estimate.soldPerDay,
    boughtPerDay: estimate.boughtPerDay,
    totalPerDay: estimate.totalPerDay,
    confidence: estimate.confidence,
    spanHours: estimate.spanHours,
  };
}
