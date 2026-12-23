import { items, priceHistory, pricesCurrent } from "@gw2-tools/db";
import { inArray, sql } from "drizzle-orm";

import {
  chunk,
  getAppState,
  sample,
  setAppState,
  type JobFn,
} from "../context.js";
import type { TriggerJob } from "./build.js";
import { ProgressReporter, UPSERT_BATCH } from "./pipeline.js";

/** Runs per full sweep of the price ID list (original cadence: ~10 minutes). */
export const PRICE_CYCLE_RUNS = 10;
export const PRICES_CURSOR_KEY = "prices_cursor";

/** Floor a date to its UTC hour — the hourly history bucket start. */
export function floorHour(date: Date): Date {
  const floored = new Date(date);
  floored.setUTCMinutes(0, 0, 0);
  return floored;
}

/**
 * Rolling price sweep: each run processes the next 1/10 of the
 * `/v2/commerce/prices` ID list, so the full catalog refreshes roughly
 * every 10 runs (the scheduler runs this every minute). The cursor is
 * an index into the ID list stored in `app_state`; it only advances
 * inside the same transaction that writes the chunk, so a failed run
 * retries the same chunk instead of skipping it. The ID list shifting
 * between runs can re-process or briefly skip an item at the seam —
 * harmless at this cadence, and the next cycle covers everything.
 *
 * Writes per processed item: `prices_current` upsert, `items.tradable`
 * set true (seeing a price is what makes an item tradable), and an
 * hourly `price_history` bucket upsert. A side with quantity 0 has no
 * quote: price and quantity are stored as NULL, never as a fake 0.
 * Prices for items not yet in `items` are skipped and reported.
 */
export function makeSyncPrices(trigger?: TriggerJob): JobFn {
  return async (ctx, options) => {
    const allIds = await ctx.api.priceIds();
    if (allIds.length === 0) {
      return {
        rowsProcessed: 0,
        details: { totalIds: 0, note: "no price ids", triggeredCompute: null },
      };
    }
    const chunkSize = Math.ceil(allIds.length / PRICE_CYCLE_RUNS);
    const storedCursor = await getAppState<number>(ctx.db, PRICES_CURSOR_KEY);
    const cursor =
      typeof storedCursor === "number" &&
      Number.isInteger(storedCursor) &&
      storedCursor >= 0 &&
      storedCursor < allIds.length
        ? storedCursor
        : 0;
    const slice = allIds.slice(cursor, cursor + chunkSize);
    const nextCursor =
      cursor + chunkSize >= allIds.length ? 0 : cursor + chunkSize;

    const progress = new ProgressReporter(ctx, "sync-prices", slice.length);
    progress.start({ totalIds: allIds.length, cursor, nextCursor });
    const { items: fetched, missingIds } = await ctx.api.prices(slice);
    progress.phase("fetched", {
      fetched: fetched.length,
      missing: missingIds.length,
    });
    const knownRows =
      fetched.length === 0
        ? []
        : await ctx.db
            .select({ id: items.id })
            .from(items)
            .where(
              inArray(
                items.id,
                fetched.map((price) => price.id),
              ),
            );
    const known = new Set(knownRows.map((row) => row.id));
    const usable = fetched.filter((price) => known.has(price.id));
    const unknownItemIds = fetched
      .filter((price) => !known.has(price.id))
      .map((price) => price.id);

    const now = ctx.now();
    const bucketStart = floorHour(now);
    const side = (detail: { quantity: number; unit_price: number }) =>
      detail.quantity > 0
        ? { price: detail.unit_price, quantity: detail.quantity }
        : { price: null, quantity: null };

    progress.phase("write-start", { usable: usable.length });
    await ctx.db.transaction(async (tx) => {
      for (const batch of chunk(usable, UPSERT_BATCH)) {
        if (batch.length === 0) continue;
        await tx
          .insert(pricesCurrent)
          .values(
            batch.map((price) => ({
              itemId: price.id,
              buyPrice: side(price.buys).price,
              buyQuantity: side(price.buys).quantity,
              sellPrice: side(price.sells).price,
              sellQuantity: side(price.sells).quantity,
              updatedAt: now,
            })),
          )
          .onConflictDoUpdate({
            target: pricesCurrent.itemId,
            set: {
              buyPrice: sql`excluded.buy_price`,
              buyQuantity: sql`excluded.buy_quantity`,
              sellPrice: sql`excluded.sell_price`,
              sellQuantity: sql`excluded.sell_quantity`,
              updatedAt: sql`excluded.updated_at`,
            },
          });
        await tx
          .insert(priceHistory)
          .values(
            batch.map((price) => ({
              itemId: price.id,
              resolution: "hourly",
              bucketStart,
              buyPrice: side(price.buys).price,
              buyQuantity: side(price.buys).quantity,
              sellPrice: side(price.sells).price,
              sellQuantity: side(price.sells).quantity,
            })),
          )
          .onConflictDoUpdate({
            target: [
              priceHistory.itemId,
              priceHistory.resolution,
              priceHistory.bucketStart,
            ],
            set: {
              buyPrice: sql`excluded.buy_price`,
              buyQuantity: sql`excluded.buy_quantity`,
              sellPrice: sql`excluded.sell_price`,
              sellQuantity: sql`excluded.sell_quantity`,
            },
          });
        await tx
          .update(items)
          .set({ tradable: true })
          .where(
            inArray(
              items.id,
              batch.map((price) => price.id),
            ),
          );
      }
      await setAppState(tx, PRICES_CURSOR_KEY, nextCursor, now);
      if (nextCursor === 0) {
        await setAppState(
          tx as typeof ctx.db,
          "prices_last_full_cycle_at",
          now.toISOString(),
          now,
        );
      }
    });

    progress.advance(slice.length);

    // Cadence wiring: a completed full price cycle triggers compute-all
    // through the runner (own lock + job_runs row). Compute failure is
    // recorded here and in compute's job_runs, but does not fail the
    // price sync — prices already committed and the cursor advanced.
    let triggeredCompute: string | null = null;
    if (nextCursor === 0 && options.triggerComputeOnCycle && trigger) {
      try {
        const outcome = await trigger("compute-all", ctx, {});
        triggeredCompute = outcome.status;
      } catch (error) {
        triggeredCompute = "error";
        ctx.log(
          `triggered compute-all threw: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return {
      rowsProcessed: usable.length,
      details: {
        totalIds: allIds.length,
        chunkSize,
        cursor,
        nextCursor,
        cycleComplete: nextCursor === 0,
        triggeredCompute,
        bucketStart: bucketStart.toISOString(),
        missingPriceIds: sample(missingIds),
        missingPriceCount: missingIds.length,
        unknownItemIds: sample(unknownItemIds),
        unknownItemCount: unknownItemIds.length,
      },
    };
  };
}

/** Price sync without compute triggering (tests, manual partial runs). */
export const syncPrices: JobFn = makeSyncPrices();
