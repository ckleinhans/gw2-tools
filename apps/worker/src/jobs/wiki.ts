import {
  containerContents,
  containerDrops,
  currencies,
  forgeIngredients,
  forgeRecipes,
  items,
  vendorOffers,
} from "@gw2-tools/db";
import { asc, eq, inArray, sql } from "drizzle-orm";

import { chunk, sample, type JobFn } from "../context.js";
import { phaseLogger } from "./pipeline.js";
import type { WikiAskEntry } from "../wiki/client.js";
import {
  parseContainerDrops,
  parseForgeRecipes,
  parseVendorOffers,
} from "../wiki/parser.js";

/**
 * Ingestion for data the official GW2 API does not provide.
 * Official API first everywhere it has data (items/prices/recipes
 * are mirrored by their own jobs); for the gaps:
 * - Mystic Forge recipes and container contents: gw2treasures is
 *   primary when GW2TREASURES_API_KEY is configured, wiki is the
 *   fallback for outputs/containers it does not cover (and the
 *   whole dataset when the key is unset or the fetch fails).
 * - Vendor offers and container drop *yields* (average counts for
 *   EV): wiki only — gw2treasures contents carry no probabilities,
 *   so they can never price a container on their own.
 * Rows carry provenance in `source` ('gw2treasures' | 'wiki').
 *
 * Safety model — a bad fetch must never destroy good data:
 * 1. All datasets are fetched and parsed before any write.
 * 2. Wiki names / treasures IDs resolve against the local `items`
 *    mirror; unresolved rows are skipped and reported.
 * 3. Each dataset must clear a minimum resolved-row count.
 * 4. Diff-size alarm: >50% row-count change aborts the sync.
 * 5. Replacement is one transaction, scoped to managed sources so
 *    curated rows survive.
 */

/**
 * SMW ask queries. Property names follow the wiki's recipe/vendor/
 * container subobject conventions (`Has ingredient`, `Has recipe
 * source`, `Has context`); the parser additionally accepts aliases.
 * Verify against the live wiki when first enabling (runbook).
 */
const VENDOR_PRINTOUTS =
  "|?Sells item|?Has vendor|?Has item cost|?Has coin cost|?Has item quantity";

export const WIKI_QUERIES = {
  forge:
    "[[Has context::Recipe]][[Has recipe source::Mystic forge]]" +
    "|?Has result|?Has ingredient|?Has quantity",
  vendor: "[[Has vendor::+]]" + VENDOR_PRINTOUTS,
  container: "[[Has drop rate::+]]|?Has drop rate|?Has drop rate label",
} as const;

/**
 * Vendor offers are partitioned by vendor-name initial. One
 * unpartitioned query hits SMW's ~5500 offset cap and silently
 * returns only vendors starting with A (verified Dec 2026: 5500
 * entries ending at "Artisan (Master Armorsmith)"), which dropped
 * most heart-vendor Chef ingredients and guild/Scribe vendors.
 * Letters that still hit the cap subdivide by second letter.
 */
export const SMW_OFFSET_CAP = 5500;

export function vendorQueries(): string[] {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  return [
    "[[Has vendor::<A]]" + VENDOR_PRINTOUTS,
    ...letters.map(
      (letter) => `[[Has vendor::~${letter}*]]` + VENDOR_PRINTOUTS,
    ),
  ];
}

export function vendorSubQueries(letter: string): string[] {
  return "abcdefghijklmnopqrstuvwxyz"
    .split("")
    .map((second) => `[[Has vendor::~${letter}${second}*]]` + VENDOR_PRINTOUTS);
}

/** Production minimums; tests override via job options. */
export const WIKI_DEFAULT_MIN_COUNTS = {
  forge: 500,
  vendor: 100,
  container: 10,
} as const;

/** Currency name aliases beyond the currency table's names. */
const CURRENCY_ALIASES: Readonly<Record<string, string>> = {
  coins: "coin",
  gems: "gem",
  laurels: "laurel",
};

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Wiki cost names -> currency slug. Vendor offers resolve by the
 * currency's name in the `currencies` table (mirrored from
 * /v2/currencies by sync-currencies), so offers attach to a currency
 * as soon as its row exists. The slug spelled out ("wvw skirmish
 * ticket") and simple plural/singular variants are registered too,
 * guarded so they never shadow another currency's real name.
 */
export function currencySlugByWikiName(
  rows: readonly { id: string; name: string }[],
): Map<string, string> {
  const byName = new Map<string, string>();
  for (const row of rows) {
    byName.set(normalizeName(row.name), row.id);
    byName.set(normalizeName(row.id), row.id);
  }
  const addAlias = (alias: string, slug: string) => {
    if (!byName.has(alias)) byName.set(alias, slug);
  };
  for (const row of rows) {
    addAlias(normalizeName(row.id.replaceAll("-", " ")), row.id);
    const name = normalizeName(row.name);
    if (name.endsWith("s")) addAlias(name.slice(0, -1), row.id);
    else addAlias(`${name}s`, row.id);
  }
  for (const [alias, slug] of Object.entries(CURRENCY_ALIASES)) {
    if (rows.some((row) => row.id === slug)) byName.set(alias, slug);
  }
  return byName;
}

export const syncWiki: JobFn = async (ctx, options) => {
  const minCounts = options.wikiMinCounts ?? WIKI_DEFAULT_MIN_COUNTS;
  const startedMs = ctx.now().getTime();
  const elapsedMs = () => Math.max(0, ctx.now().getTime() - startedMs);
  // Progress logs: this is a weekly multi-minute job, so log each
  // phase and throttle page progress to every 10 pages or 10s —
  // enough to tell a slow run from a stuck one in docker logs
  // without a line per request.
  const progress = phaseLogger(ctx, "sync-wiki");
  progress("start", { treasuresConfigured: ctx.treasures !== null });

  const fetchDataset = async (
    dataset: "forge" | "vendor" | "container",
    query: string,
    pageSize?: number,
  ): Promise<WikiAskEntry[]> => {
    progress("dataset-start", { dataset, source: "wiki" });
    const datasetStartedMs = ctx.now().getTime();
    let lastLoggedPage = 0;
    let lastLoggedMs = datasetStartedMs;
    const entries = (await ctx.wiki.askAll(
      query,
      ({ pages, rows, pageSize: size }) => {
        const nowMs = ctx.now().getTime();
        if (pages - lastLoggedPage >= 10 || nowMs - lastLoggedMs >= 10_000) {
          lastLoggedPage = pages;
          lastLoggedMs = nowMs;
          progress("dataset-progress", {
            dataset,
            pages,
            rows,
            pageSize: size,
          });
        }
      },
      pageSize === undefined ? undefined : { pageSize },
    )) as WikiAskEntry[];
    progress("dataset-fetched", {
      dataset,
      entries: entries.length,
      datasetElapsedMs: Math.max(0, ctx.now().getTime() - datasetStartedMs),
    });
    return entries;
  };

  // Vendor offers: partitioned queries (see vendorQueries), deduped
  // by subobject title. A letter partition at the SMW offset cap
  // subdivides by second letter instead of truncating.
  const fetchVendorEntries = async (): Promise<WikiAskEntry[]> => {
    const byTitle = new Map<string, WikiAskEntry>();
    const addAll = (entries: WikiAskEntry[]) => {
      for (const entry of entries) byTitle.set(entry.fulltext, entry);
    };
    for (const query of vendorQueries()) {
      const entries = await fetchDataset("vendor", query, 500);
      addAll(entries);
      const letter = /~([A-Z])\*/.exec(query)?.[1];
      if (letter !== undefined && entries.length >= SMW_OFFSET_CAP) {
        progress("dataset-subdivide", { dataset: "vendor", letter });
        for (const subQuery of vendorSubQueries(letter)) {
          addAll(await fetchDataset("vendor", subQuery, 500));
        }
      }
    }
    return [...byTitle.values()];
  };

  // 1. Fetch + parse everything before touching the DB.
  const forgeEntries = await fetchDataset("forge", WIKI_QUERIES.forge);
  const vendorEntries = await fetchVendorEntries();
  const containerEntries = await fetchDataset(
    "container",
    WIKI_QUERIES.container,
  );
  const forge = parseForgeRecipes(forgeEntries ?? []);
  const vendor = parseVendorOffers(vendorEntries ?? []);
  const container = parseContainerDrops(containerEntries ?? []);
  progress("parsed", {
    forge: { rows: forge.rows.length, invalid: forge.invalid.length },
    vendor: { rows: vendor.rows.length, invalid: vendor.invalid.length },
    container: {
      rows: container.rows.length,
      invalid: container.invalid.length,
    },
  });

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
  const currencySlugByName = currencySlugByWikiName(currencyRows);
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
    source: "wiki" | "gw2treasures";
    notes: string | null;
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
        source: "wiki",
        notes: null,
        ingredients,
      });
    }
  }

  progress("dataset-resolved", {
    dataset: "forge",
    resolved: forgeRows.length,
    unresolved: unresolved.forge.length,
  });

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

  // The full vendor dataset is ~73k offers, mostly the same offer
  // repeated at every heart vendor. Keep distinct offers, capped
  // to the three cheapest per item+currency, so the DB and the
  // compute solver stay bounded without losing the best prices.
  const dedupedVendorRows = (() => {
    const distinct = new Map<string, (typeof vendorRows)[number]>();
    for (const row of vendorRows) {
      const key = `${row.itemId}|${row.currencyId}|${row.costAmount}|${row.quantity}`;
      if (!distinct.has(key)) distinct.set(key, row);
    }
    const byItemCurrency = new Map<string, (typeof vendorRows)[number][]>();
    for (const row of distinct.values()) {
      const key = `${row.itemId}|${row.currencyId}`;
      const list = byItemCurrency.get(key) ?? [];
      list.push(row);
      byItemCurrency.set(key, list);
    }
    const kept: (typeof vendorRows)[number][] = [];
    for (const list of byItemCurrency.values()) {
      list.sort(
        (a, b) =>
          a.costAmount / Math.max(1, a.quantity) -
          b.costAmount / Math.max(1, b.quantity),
      );
      kept.push(...list.slice(0, 3));
    }
    return kept;
  })();
  vendorRows.length = 0;
  vendorRows.push(...dedupedVendorRows);

  progress("dataset-resolved", {
    dataset: "vendor",
    resolved: vendorRows.length,
    unresolved: unresolved.vendor.length,
  });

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

  progress("dataset-resolved", {
    dataset: "container",
    resolved: containerRows.length,
    unresolved: unresolved.container.length,
  });

  // 2b. gw2treasures primary for forge recipes + container contents.
  // Any failure (or no key) leaves the wiki rows as the fallback.
  const itemIds = new Set(itemRows.map((row) => row.id));
  const currencySlugByNumericId = new Map<number, string>(
    [
      [1, "coin"],
      [2, "karma"],
      [3, "laurel"],
      [4, "gem"],
    ].filter(([, slug]) => currencyRows.some((row) => row.id === slug)) as [
      number,
      string,
    ][],
  );
  interface ContentRow {
    containerItemId: number;
    dropItemId: number | null;
    currencyId: string | null;
    chance: string;
    quantityMin: number;
    quantityMax: number;
    source: "wiki" | "gw2treasures";
  }
  let contentRows: ContentRow[] = containerRows.map((row) => ({
    containerItemId: row.containerItemId,
    dropItemId: row.dropItemId,
    currencyId: row.currencyId,
    chance: "Unknown",
    quantityMin: 1,
    quantityMax: 1,
    source: "wiki" as const,
  }));
  const treasuresDetails: Record<string, unknown> = {
    configured: ctx.treasures !== null,
  };
  if (ctx.treasures) {
    progress("treasures-start", { source: "gw2treasures" });
    try {
      const [forgeOutputIds, containerIds] = await Promise.all([
        ctx.treasures.mysticForgeItemIds(),
        ctx.treasures.containerItemIds(),
      ]);
      progress("treasures-indexes", {
        forgeOutputs: forgeOutputIds.length,
        containers: containerIds.length,
      });
      // Forge: per-output lookups, bounded concurrency.
      const treasuresForge: typeof forgeRows = [];
      const coveredOutputs = new Set<number>();
      const queue = forgeOutputIds.filter((id) => itemIds.has(id));
      let cursor = 0;
      let forgeLookupsDone = 0;
      await Promise.all(
        Array.from({ length: Math.min(8, queue.length) }, async () => {
          while (cursor < queue.length) {
            const outputId = queue[cursor++]!;
            const recipes = await ctx.treasures!.mysticForgeRecipes(outputId);
            forgeLookupsDone++;
            if (forgeLookupsDone % 250 === 0) {
              progress("treasures-forge-progress", {
                lookupsDone: forgeLookupsDone,
                lookupsTotal: queue.length,
                recipes: treasuresForge.length,
              });
            }
            for (const recipe of recipes) {
              if (
                recipe.ingredients.length === 0 ||
                recipe.ingredients.some((i) => !itemIds.has(i.itemId))
              ) {
                continue;
              }
              coveredOutputs.add(outputId);
              treasuresForge.push({
                outputItemId: outputId,
                outputCount: recipe.outputQuantity ?? recipe.outputMin ?? 1,
                source: "gw2treasures",
                notes:
                  recipe.outputMin !== undefined &&
                  recipe.outputMax !== undefined &&
                  recipe.outputMin !== recipe.outputMax
                    ? `yield ${recipe.outputMin}-${recipe.outputMax}`
                    : null,
                ingredients: recipe.ingredients.map((ingredient, position) => ({
                  position,
                  itemId: ingredient.itemId,
                  currencyId: null,
                  count: ingredient.quantity,
                })),
              });
            }
          }
        }),
      );
      progress("treasures-forge-fetched", {
        lookupsDone: forgeLookupsDone,
        recipes: treasuresForge.length,
      });
      // Container contents: bulk lookup.
      progress("treasures-contents-start", {
        containers: containerIds.length,
      });
      const bulk = await ctx.treasures.containerContents(
        containerIds.filter((id) => itemIds.has(id)),
      );
      const treasuresContents: ContentRow[] = [];
      const coveredContainers = new Set<number>();
      for (const entry of bulk.items) {
        for (const content of entry.contents) {
          if (content.type === "Item") {
            if (!itemIds.has(content.id)) continue;
            coveredContainers.add(entry.id);
            treasuresContents.push({
              containerItemId: entry.id,
              dropItemId: content.id,
              currencyId: null,
              chance: content.chance,
              quantityMin: content.quantity,
              quantityMax: content.quantity,
              source: "gw2treasures",
            });
          } else {
            const slug = currencySlugByNumericId.get(content.id);
            if (!slug) continue;
            coveredContainers.add(entry.id);
            treasuresContents.push({
              containerItemId: entry.id,
              dropItemId: null,
              currencyId: slug,
              chance: "Guaranteed",
              quantityMin: content.min,
              quantityMax: content.max,
              source: "gw2treasures",
            });
          }
        }
      }
      if (treasuresForge.length >= minCounts.forge) {
        // Primary replaces wiki for covered outputs; wiki remains
        // fallback for outputs gw2treasures does not cover.
        const wikiFallback = forgeRows.filter(
          (row) => !coveredOutputs.has(row.outputItemId),
        );
        forgeRows.length = 0;
        forgeRows.push(...treasuresForge, ...wikiFallback);
        treasuresDetails.forgeRecipes = treasuresForge.length;
        treasuresDetails.forgeWikiFallback = wikiFallback.length;
      } else {
        treasuresDetails.forgeRecipes = treasuresForge.length;
        treasuresDetails.forgeFallbackReason = "below minimum";
      }
      if (treasuresContents.length >= minCounts.container) {
        contentRows = [
          ...treasuresContents,
          ...contentRows.filter(
            (row) => !coveredContainers.has(row.containerItemId),
          ),
        ];
        treasuresDetails.containerContents = treasuresContents.length;
      } else {
        treasuresDetails.containerContents = treasuresContents.length;
        treasuresDetails.containerFallbackReason = "below minimum";
      }
      progress("treasures-fetched", {
        forgeRecipes: treasuresForge.length,
        containerContents: treasuresContents.length,
      });
    } catch (error) {
      treasuresDetails.error =
        error instanceof Error ? error.message : String(error);
      treasuresDetails.fallback = "wiki";
      ctx.log(
        "job sync-wiki treasures failed, falling back to wiki",
        {
          job: "sync-wiki",
          phase: "treasures-fallback",
          elapsedMs: elapsedMs(),
          errorMessage: treasuresDetails.error,
        },
        "warn",
      );
    }
  }

  // 3 + 4. Minimum counts and diff-size alarm, before any write.
  const existing = {
    forge: await countManagedRows(ctx, "forge_recipes"),
    vendor: await countWikiRows(ctx, "vendor_offers"),
    container: await countWikiRows(ctx, "container_drops"),
    contents: await countManagedRows(ctx, "container_contents"),
  };
  const fresh = {
    forge: forgeRows.length,
    vendor: vendorRows.length,
    container: containerRows.length,
    contents: contentRows.length,
  };
  progress("checks", { fresh, existing });
  for (const dataset of ["forge", "vendor", "container", "contents"] as const) {
    const minimum =
      dataset === "contents" ? minCounts.container : minCounts[dataset];
    if (fresh[dataset] < minimum) {
      throw new Error(
        `sync-wiki aborted: ${dataset} resolved ${fresh[dataset]} rows, ` +
          `below minimum ${minimum}; keeping existing data`,
      );
    }
    const old = existing[dataset];
    // Shrink alarm only: growth is not data loss (the vendor
    // partitioning fix legitimately grows that dataset several
    // times over), and duplicate explosion is bounded by dedupe.
    if (old > 0 && fresh[dataset] < old * 0.5) {
      throw new Error(
        `sync-wiki aborted: ${dataset} row count would shrink ` +
          `${old} -> ${fresh[dataset]} (>50%); keeping existing data`,
      );
    }
  }

  // 5. Replace wiki-sourced rows in one transaction.
  progress("write-start", { fresh });
  const now = ctx.now();
  await ctx.db.transaction(async (tx) => {
    await tx
      .delete(forgeRecipes)
      .where(inArray(forgeRecipes.source, ["wiki", "gw2treasures"]));
    for (const row of forgeRows) {
      const inserted = await tx
        .insert(forgeRecipes)
        .values({
          outputItemId: row.outputItemId,
          outputCount: row.outputCount,
          source: row.source,
          notes: row.notes,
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
    await tx
      .delete(containerContents)
      .where(inArray(containerContents.source, ["wiki", "gw2treasures"]));
    for (const batch of chunk(contentRows, 500)) {
      if (batch.length > 0) {
        await tx
          .insert(containerContents)
          .values(batch.map((row) => ({ ...row, updatedAt: now })));
      }
    }
    // Only wiki-sourced yields are replaced; curated rows survive.
    await tx.delete(containerDrops).where(eq(containerDrops.source, "wiki"));
    for (const batch of chunk(containerRows, 500)) {
      if (batch.length > 0) {
        await tx.insert(containerDrops).values(
          batch.map((row) => ({
            ...row,
            source: "wiki",
            observedAt: null,
            method: "wiki drop-rate research (GFDL)",
            updatedAt: now,
          })),
        );
      }
    }
  });
  progress("write-complete", { fresh });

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
    rowsProcessed:
      fresh.forge + fresh.vendor + fresh.container + fresh.contents,
    details: {
      source: "gw2treasures primary (forge/contents), wiki fallback (GFDL)",
      treasures: treasuresDetails,
      contents: { resolved: fresh.contents, existingRows: existing.contents },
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

async function countManagedRows(
  ctx: Parameters<JobFn>[0],
  table: "forge_recipes" | "container_contents",
): Promise<number> {
  const result = (await ctx.db.execute(
    sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)} WHERE source IN ('wiki', 'gw2treasures')`,
  )) as { rows: { n: number }[] };
  return result.rows[0]?.n ?? 0;
}
