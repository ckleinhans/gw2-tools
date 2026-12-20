import {
  containerDrops,
  currencies,
  forgeIngredients,
  forgeRecipes,
  items,
  vendorOffers,
} from "@gw2-tools/db";
import { asc, eq, sql } from "drizzle-orm";

import { chunk, sample, type JobFn } from "../context.js";
import type { WikiAskEntry } from "../wiki/client.js";
import {
  parseContainerDrops,
  parseForgeRecipes,
  parseVendorOffers,
} from "../wiki/parser.js";

/**
 * Wiki ingestion (Mystic Forge recipes, vendor offers, container
 * drops) from the GW2 Wiki's Semantic MediaWiki API. Wiki content is
 * GFDL-licensed; stored rows carry `source = 'wiki'` (attribution in
 * README.md). The official API has never exposed forge
 * recipes, so this is the only source for them.
 *
 * Safety model — the wiki is human-edited and its SMW schema is not a
 * stable contract, so a bad fetch must never destroy good data:
 * 1. All three datasets are fetched and parsed before any write.
 * 2. Item names resolve against the local `items` mirror; unresolved
 *    rows are skipped and reported, never invented.
 * 3. Each dataset must clear a minimum resolved-row count.
 * 4. Diff-size alarm: if a dataset's new row count differs from the
 *    existing wiki row count by more than 50% (and existing > 0), the
 *    whole sync aborts and old data stays.
 * 5. Replacement happens in one transaction, scoped to
 *    `source = 'wiki'` rows so curated rows survive.
 * Any failure before step 5 leaves the previous data untouched.
 */

/**
 * SMW ask queries. Property names follow the wiki's recipe/vendor/
 * container subobject conventions (`Has ingredient`, `Has recipe
 * source`, `Has context`); the parser additionally accepts aliases.
 * Verify against the live wiki when first enabling (runbook).
 */
export const WIKI_QUERIES = {
  forge:
    "[[Has context::Recipe]][[Has recipe source::Mystic forge]]" +
    "|?Has result|?Has ingredient|?Has quantity",
  vendor:
    "[[Has context::Vendor]]|?Has item|?Has vendor|?Has cost|?Has quantity",
  container:
    "[[Has context::Container]]" +
    "|?Has container|?Has drop|?Has average count|?Has sample size",
} as const;

/** Production minimums; tests override via job options. */
export const WIKI_DEFAULT_MIN_COUNTS = {
  forge: 500,
  vendor: 100,
  container: 10,
} as const;

/** Currency name aliases beyond the seeded currency names. */
const CURRENCY_ALIASES: Readonly<Record<string, string>> = {
  coins: "coin",
  gems: "gem",
  laurels: "laurel",
};

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

export const syncWiki: JobFn = async (ctx, options) => {
  const minCounts = options.wikiMinCounts ?? WIKI_DEFAULT_MIN_COUNTS;

  // 1. Fetch + parse everything before touching the DB.
  const [forgeEntries, vendorEntries, containerEntries] = [
    await ctx.wiki.askAll(WIKI_QUERIES.forge),
    await ctx.wiki.askAll(WIKI_QUERIES.vendor),
    await ctx.wiki.askAll(WIKI_QUERIES.container),
  ] as WikiAskEntry[][];
  const forge = parseForgeRecipes(forgeEntries ?? []);
  const vendor = parseVendorOffers(vendorEntries ?? []);
  const container = parseContainerDrops(containerEntries ?? []);

  // 2. Resolve names against the local mirror.
  const [itemRows, currencyRows] = await Promise.all([
    ctx.db
      .select({ id: items.id, name: items.name })
      .from(items)
      .orderBy(asc(items.id)),
    ctx.db
      .select({ id: currencies.id, name: currencies.name })
      .from(currencies),
  ]);
  const itemIdByName = new Map<string, number>();
  for (const row of itemRows) {
    // Duplicate names exist in GW2; lowest id wins, deterministically.
    if (!itemIdByName.has(row.name)) itemIdByName.set(row.name, row.id);
  }
  const currencySlugByName = new Map<string, string>();
  for (const row of currencyRows) {
    currencySlugByName.set(normalizeName(row.name), row.id);
    currencySlugByName.set(normalizeName(row.id), row.id);
  }
  for (const [alias, slug] of Object.entries(CURRENCY_ALIASES)) {
    if (currencyRows.some((row) => row.id === slug)) {
      currencySlugByName.set(alias, slug);
    }
  }
  const resolveItem = (name: string) => itemIdByName.get(name);
  const resolveCurrency = (name: string) =>
    currencySlugByName.get(normalizeName(name));

  const unresolved = {
    forge: [] as string[],
    vendor: [] as string[],
    container: [] as string[],
  };

  const forgeRows: {
    outputItemId: number;
    outputCount: number;
    ingredients: {
      position: number;
      itemId: number | null;
      currencyId: string | null;
      count: number;
    }[];
  }[] = [];
  for (const row of forge.rows) {
    const outputItemId = resolveItem(row.outputName);
    if (outputItemId === undefined) {
      unresolved.forge.push(row.outputName);
      continue;
    }
    const ingredients: (typeof forgeRows)[number]["ingredients"] = [];
    let ok = true;
    for (const [position, ingredient] of row.ingredients.entries()) {
      const itemId = resolveItem(ingredient.name);
      const currencyId =
        itemId === undefined ? resolveCurrency(ingredient.name) : undefined;
      if (itemId === undefined && currencyId === undefined) {
        unresolved.forge.push(ingredient.name);
        ok = false;
        break;
      }
      ingredients.push({
        position,
        itemId: itemId ?? null,
        currencyId: currencyId ?? null,
        count: ingredient.count,
      });
    }
    if (ok) {
      forgeRows.push({
        outputItemId,
        outputCount: row.outputCount,
        ingredients,
      });
    }
  }

  const vendorRows: {
    itemId: number;
    vendorName: string | null;
    currencyId: string;
    costAmount: number;
    quantity: number;
  }[] = [];
  for (const row of vendor.rows) {
    const itemId = resolveItem(row.itemName);
    const currencyId = resolveCurrency(row.costCurrencyName);
    if (itemId === undefined || currencyId === undefined) {
      unresolved.vendor.push(
        itemId === undefined ? row.itemName : row.costCurrencyName,
      );
      continue;
    }
    vendorRows.push({
      itemId,
      vendorName: row.vendorName,
      currencyId,
      costAmount: row.costAmount,
      quantity: row.quantity,
    });
  }

  const containerRows: {
    containerItemId: number;
    dropItemId: number | null;
    currencyId: string | null;
    averageCount: number;
    sampleSize: number | null;
  }[] = [];
  for (const row of container.rows) {
    const containerItemId = resolveItem(row.containerName);
    const dropItemId = resolveItem(row.dropName);
    const currencyId =
      dropItemId === undefined ? resolveCurrency(row.dropName) : undefined;
    if (
      containerItemId === undefined ||
      (dropItemId === undefined && currencyId === undefined)
    ) {
      unresolved.container.push(
        containerItemId === undefined ? row.containerName : row.dropName,
      );
      continue;
    }
    containerRows.push({
      containerItemId,
      dropItemId: dropItemId ?? null,
      currencyId: currencyId ?? null,
      averageCount: row.averageCount,
      sampleSize: row.sampleSize,
    });
  }

  // 3 + 4. Minimum counts and diff-size alarm, before any write.
  const existing = {
    forge: await countWikiRows(ctx, "forge_recipes"),
    vendor: await countWikiRows(ctx, "vendor_offers"),
    container: await countWikiRows(ctx, "container_drops"),
  };
  const fresh = {
    forge: forgeRows.length,
    vendor: vendorRows.length,
    container: containerRows.length,
  };
  for (const dataset of ["forge", "vendor", "container"] as const) {
    if (fresh[dataset] < minCounts[dataset]) {
      throw new Error(
        `sync-wiki aborted: ${dataset} resolved ${fresh[dataset]} rows, ` +
          `below minimum ${minCounts[dataset]}; keeping existing data`,
      );
    }
    const old = existing[dataset];
    if (old > 0 && Math.abs(fresh[dataset] - old) / old > 0.5) {
      throw new Error(
        `sync-wiki aborted: ${dataset} row count would change ` +
          `${old} -> ${fresh[dataset]} (>50%); keeping existing data`,
      );
    }
  }

  // 5. Replace wiki-sourced rows in one transaction.
  const now = ctx.now();
  await ctx.db.transaction(async (tx) => {
    await tx.delete(forgeRecipes).where(eq(forgeRecipes.source, "wiki"));
    for (const row of forgeRows) {
      const inserted = await tx
        .insert(forgeRecipes)
        .values({
          outputItemId: row.outputItemId,
          outputCount: row.outputCount,
          source: "wiki",
          updatedAt: now,
        })
        .returning({ id: forgeRecipes.id });
      const forgeRecipeId = inserted[0]?.id;
      if (forgeRecipeId === undefined) {
        throw new Error("forge recipe insert returned no id");
      }
      if (row.ingredients.length > 0) {
        await tx.insert(forgeIngredients).values(
          row.ingredients.map((ingredient) => ({
            forgeRecipeId,
            ...ingredient,
          })),
        );
      }
    }
    await tx.delete(vendorOffers).where(eq(vendorOffers.source, "wiki"));
    for (const batch of chunk(vendorRows, 500)) {
      if (batch.length > 0) {
        await tx
          .insert(vendorOffers)
          .values(
            batch.map((row) => ({ ...row, source: "wiki", updatedAt: now })),
          );
      }
    }
    await tx.delete(containerDrops).where(eq(containerDrops.source, "wiki"));
    for (const batch of chunk(containerRows, 500)) {
      if (batch.length > 0) {
        await tx
          .insert(containerDrops)
          .values(
            batch.map((row) => ({ ...row, source: "wiki", updatedAt: now })),
          );
      }
    }
  });

  const datasetDetails = (
    parsed: { rows: unknown[]; invalid: unknown[] },
    resolved: number,
    unresolvedNames: string[],
    existingCount: number,
  ) => ({
    parsed: parsed.rows.length,
    resolved,
    invalid: sample(parsed.invalid),
    invalidCount: parsed.invalid.length,
    unresolved: sample([...new Set(unresolvedNames)]),
    unresolvedCount: unresolvedNames.length,
    existingWikiRows: existingCount,
  });

  return {
    rowsProcessed: fresh.forge + fresh.vendor + fresh.container,
    details: {
      source: "wiki (GFDL)",
      forge: datasetDetails(
        forge,
        fresh.forge,
        unresolved.forge,
        existing.forge,
      ),
      vendor: datasetDetails(
        vendor,
        fresh.vendor,
        unresolved.vendor,
        existing.vendor,
      ),
      container: datasetDetails(
        container,
        fresh.container,
        unresolved.container,
        existing.container,
      ),
    },
  };
};

async function countWikiRows(
  ctx: Parameters<JobFn>[0],
  table: "forge_recipes" | "vendor_offers" | "container_drops",
): Promise<number> {
  const result = (await ctx.db.execute(
    sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)} WHERE source = 'wiki'`,
  )) as { rows: { n: number }[] };
  return result.rows[0]?.n ?? 0;
}
