import { currencies } from "@gw2-tools/db";
import { sql } from "drizzle-orm";

import { sample, type JobFn } from "../context.js";
import { phaseLogger } from "./pipeline.js";

/**
 * Mirror `/v2/currencies` into the `currencies` table.
 *
 * The table is keyed by slug, not API id: vendor offers, recipe
 * ingredients, and exchange recipes already reference slugs, and the
 * wiki job resolves vendor cost names against the names in this
 * table. So a currency's slug is its slugified API name, except the
 * seeded slugs below, which existing rows already reference and
 * which slugifying would change (`WvW Skirmish Claim Ticket` would
 * become `wvw-skirmish-claim-ticket`, orphaning its offers).
 *
 * API quirks handled here, not downstream:
 * - id 74 has an empty name; it is skipped and reported.
 * - Gaeting Crystal appears twice (ids 39 and 77); the first id wins
 *   and the duplicate is reported, so one slug holds one row.
 *
 * Rows are upserted, never deleted: a currency vanishing from the
 * API must not cascade into offers/recipes that reference it.
 */

/** Seeded name -> slug, preserved over the slugified name. */
export const PRESERVED_CURRENCY_SLUGS: Readonly<Record<string, string>> = {
  Coin: "coin",
  Karma: "karma",
  Laurel: "laurel",
  Gem: "gem",
  "Spirit Shard": "spirit-shard",
  "Fractal Relic": "fractal-relic",
  "WvW Skirmish Claim Ticket": "wvw-skirmish-ticket",
  "Provisioner Token": "provisioner-token",
};

/** "Lump of Aurillium" -> "lump-of-aurillium". */
export function slugifyCurrencyName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function currencySlug(name: string): string {
  return PRESERVED_CURRENCY_SLUGS[name.trim()] ?? slugifyCurrencyName(name);
}

export const syncCurrencies: JobFn = async (ctx) => {
  const progress = phaseLogger(ctx, "sync-currencies");
  const ids = await ctx.api.currencyIds();
  const { items: fetched, missingIds } = await ctx.api.currencies(ids);
  progress("fetched", { ids: ids.length, fetched: fetched.length });

  const rows: { id: string; name: string; icon: string | null }[] = [];
  const seenSlugs = new Set<string>();
  const skippedEmpty: number[] = [];
  const skippedDuplicates: { id: number; slug: string }[] = [];
  // Lowest API id first, so duplicate names resolve deterministically.
  for (const currency of [...fetched].sort((a, b) => a.id - b.id)) {
    const name = currency.name.trim();
    const slug = name ? currencySlug(name) : "";
    if (!slug) {
      skippedEmpty.push(currency.id);
      continue;
    }
    if (seenSlugs.has(slug)) {
      skippedDuplicates.push({ id: currency.id, slug });
      continue;
    }
    seenSlugs.add(slug);
    rows.push({ id: slug, name, icon: currency.icon ?? null });
  }

  if (rows.length > 0) {
    await ctx.db
      .insert(currencies)
      .values(rows)
      .onConflictDoUpdate({
        target: currencies.id,
        set: { name: sql`excluded.name`, icon: sql`excluded.icon` },
      });
  }
  progress("upserted", { rows: rows.length });

  return {
    rowsProcessed: rows.length,
    details: {
      apiIds: ids.length,
      missingIds: sample(missingIds),
      skippedEmptyIds: skippedEmpty,
      skippedDuplicates,
    },
  };
};
