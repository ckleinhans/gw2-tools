import { items } from "@gw2-tools/db";
import type { Gw2Item } from "@gw2-tools/gw2-api";
import { sql } from "drizzle-orm";

import { chunk, sample, type JobFn } from "../context.js";
import { pipelined, ProgressReporter, UPSERT_BATCH } from "./pipeline.js";

/**
 * IDs per API bulk call (the client chunks to 200/request internally
 * and overlaps those requests). Sized so one batch keeps the client's
 * request concurrency busy while the previous batch writes.
 */
const FETCH_BATCH = 4_000;

function toRow(item: Gw2Item, now: Date) {
  return {
    id: item.id,
    name: item.name,
    type: item.type,
    rarity: item.rarity ?? null,
    level: item.level ?? 0,
    vendorValue: item.vendor_value ?? 0,
    icon: item.icon ?? null,
    chatLink: item.chat_link ?? null,
    flags: item.flags ?? [],
    gameTypes: item.game_types ?? [],
    restrictions: item.restrictions ?? [],
    details: (item.details ?? null) as Record<string, unknown> | null,
    // Insert-only: `tradable` is owned by sync-prices. The upsert below
    // deliberately does not update it, so re-syncing items can never
    // clobber a tradable flag prices already established.
    tradable: false,
    updatedAt: now,
  };
}

/**
 * Mirror `/v2/items` into `items`.
 *
 * Incremental by default: only IDs not already in the DB are fetched
 * (new items appear with game builds). `--full` re-fetches and upserts
 * every item, refreshing names/details. Idempotent either way: upserts
 * keyed on item id, in transaction batches so a failed batch leaves no
 * partial rows from that batch. Fetching the next batch overlaps
 * writing the current one (see pipelined()).
 */
export const syncItems: JobFn = async (ctx, options) => {
  const allIds = await ctx.api.itemIds();
  let targetIds = allIds;
  let alreadyKnown = 0;
  if (!options.full) {
    const existing = await ctx.db.select({ id: items.id }).from(items);
    const known = new Set(existing.map((row) => row.id));
    targetIds = allIds.filter((id) => !known.has(id));
    alreadyKnown = allIds.length - targetIds.length;
  }

  let upserted = 0;
  const missingIds: number[] = [];
  const progress = new ProgressReporter(ctx, "sync-items", targetIds.length);
  progress.start({
    mode: options.full ? "full" : "incremental",
    totalIds: allIds.length,
    alreadyKnown,
  });
  await pipelined(
    chunk(targetIds, FETCH_BATCH),
    (batch) => ctx.api.items(batch),
    async ({ items: fetched, missingIds: missing }, batch) => {
      missingIds.push(...missing);
      const now = ctx.now();
      await ctx.db.transaction(async (tx) => {
        for (const rows of chunk(
          fetched.map((item) => toRow(item, now)),
          UPSERT_BATCH,
        )) {
          if (rows.length === 0) continue;
          await tx
            .insert(items)
            .values(rows)
            .onConflictDoUpdate({
              target: items.id,
              set: {
                name: sql`excluded.name`,
                type: sql`excluded.type`,
                rarity: sql`excluded.rarity`,
                level: sql`excluded.level`,
                vendorValue: sql`excluded.vendor_value`,
                icon: sql`excluded.icon`,
                chatLink: sql`excluded.chat_link`,
                flags: sql`excluded.flags`,
                gameTypes: sql`excluded.game_types`,
                restrictions: sql`excluded.restrictions`,
                details: sql`excluded.details`,
                updatedAt: sql`excluded.updated_at`,
                // NOTE: tradable intentionally absent (see toRow).
              },
            });
          upserted += rows.length;
        }
      });
      progress.advance(batch.length);
    },
  );

  return {
    rowsProcessed: upserted,
    details: {
      mode: options.full ? "full" : "incremental",
      totalIds: allIds.length,
      alreadyKnown,
      fetched: targetIds.length,
      missingIds: sample(missingIds),
      missingCount: missingIds.length,
    },
  };
};
