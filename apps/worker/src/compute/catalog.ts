import {
  rationalFromDecimal,
  type Catalog,
  type ForgeRecipe,
  type Ingredient,
  type PriceQuote,
  type Rational,
  type Recipe,
  type VendorOffer,
} from "@gw2-tools/core";
import {
  appState,
  containerContents,
  containerDrops,
  currencies,
  exchangeRates,
  exchangeRecipes,
  forgeIngredients,
  forgeRecipes,
  items,
  pricesCurrent,
  recipeIngredients,
  recipes,
  salvageEntries,
  vendorOffers,
  type Db,
} from "@gw2-tools/db";
import { asc, desc, eq, sql } from "drizzle-orm";

/**
 * Catalog snapshot loading for compute jobs.
 *
 * Everything a compute run needs is read inside one REPEATABLE READ,
 * READ ONLY transaction, so a price sweep landing mid-load cannot mix
 * two catalog generations into one materialization. Computation then
 * happens in memory (no transaction held open), and results replace
 * the old materialization in a separate write transaction — readers
 * only ever see a complete old or complete new set.
 *
 * Rows that cannot be represented safely in core (non-positive output
 * counts, empty ingredient lists, vendor offers without a currency,
 * malformed exchange-recipe JSON, ...) are excluded and reported in
 * `diagnostics` instead of failing the whole run or silently
 * corrupting math. The DB schema has no CHECK constraints for several
 * of these, and wiki/curated data is human-edited.
 */

export interface CatalogItem {
  id: number;
  name: string;
  type: string;
  rarity: string | null;
  vendorValue: number;
  tradable: boolean;
  details: Record<string, unknown> | null;
}

export interface ExchangeQuote {
  pair: string;
  quantity: number;
  coinsPerGem: number;
  recordedAt: Date;
}

/** One side of an exchange recipe; amounts may be fractional outputs. */
export type ExchangeAmount =
  | { kind: "item"; itemId: number; amount: Rational }
  | { kind: "currency"; currencyId: string; amount: Rational };

export interface ParsedExchangeRecipe {
  id: number;
  name: string;
  inputs: ExchangeAmount[];
  outputs: ExchangeAmount[];
  source: string;
}

export interface ContainerDropRow {
  id: number;
  containerItemId: number;
  dropItemId: number | null;
  currencyId: string | null;
  averageCount: number;
  sampleSize: number | null;
  source: string;
  observedAt: Date | null;
  method: string | null;
}

export interface ContainerContentRow {
  containerItemId: number;
  dropItemId: number | null;
  currencyId: string | null;
  chance: string;
  quantityMin: number;
  quantityMax: number;
  source: string;
}

export interface SalvageEntryRow {
  id: number;
  itemId: number | null;
  itemType: string | null;
  rarity: string | null;
  kitItemId: number | null;
  resultItemId: number;
  averageCount: number;
  sampleSize: number | null;
  source: string;
  observedAt: Date | null;
  method: string | null;
}

export interface InvalidRow {
  id: number;
  reason: string;
}

export interface CatalogDiagnostics {
  invalidRecipes: InvalidRow[];
  invalidForgeRecipes: InvalidRow[];
  invalidVendorOffers: InvalidRow[];
  invalidExchangeRecipes: InvalidRow[];
  /** Container drop row ids with an unusable average count/target. */
  invalidContainerDropIds: number[];
  /** Salvage entry row ids with an unusable average count/target. */
  invalidSalvageEntryIds: number[];
  /** Price rows ignored because the item is not tradable. */
  ignoredNonTradablePrices: number;
  /** Currency slugs referenced by data but absent from `currencies`. */
  unknownCurrencyIds: string[];
}

export interface CatalogSnapshot {
  /** When the snapshot load began (the run's logical as-of time). */
  snapshotAt: Date;
  items: ReadonlyMap<number, CatalogItem>;
  /** All item ids, ascending — the solveAll input. */
  itemIds: readonly number[];
  /** Core catalog: prices (tradable items only), recipes, forge, vendor. */
  catalog: Catalog;
  /** Valid vendor offers with their DB ids (for valuation labels). */
  vendorOfferRows: readonly { id: number; offer: VendorOffer }[];
  containerDrops: readonly ContainerDropRow[];
  containerContents: readonly ContainerContentRow[];
  salvageEntries: readonly SalvageEntryRow[];
  exchangeRecipes: readonly ParsedExchangeRecipe[];
  /** Latest quote per pair (`gems_to_gold`, `gold_to_gems`). */
  exchangeQuotes: ReadonlyMap<string, ExchangeQuote>;
  /**
   * Delta reference per item: latest daily sell price at or before
   * 7 days before the snapshot (within the prior 7 days). Empty unless
   * `includeDeltaHistory` was requested.
   */
  deltaReference: ReadonlyMap<number, { sellPrice: number; bucketStart: Date }>;
  pricesLastFullCycleAt: Date | null;
  /** Freshness span of `prices_current` rows actually used. */
  priceRange: { oldest: Date; newest: Date; count: number } | null;
  diagnostics: CatalogDiagnostics;
}

export interface LoadCatalogOptions {
  /** Load container drops + salvage entries (EV rankings). */
  includeEvData?: boolean;
  /** Load the 7-day delta reference prices (front-page rankings). */
  includeDeltaHistory?: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1_000;

function isPositiveInt(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

interface IngredientRow {
  position: number;
  itemId: number | null;
  currencyId: string | null;
  count: number;
}

/** Convert DB ingredient rows to core ingredients, or explain why not. */
function toIngredients(rows: readonly IngredientRow[]): Ingredient[] | string {
  if (rows.length === 0) return "no ingredients";
  const ingredients: Ingredient[] = [];
  for (const row of rows) {
    if (!isPositiveInt(row.count)) {
      return `ingredient count ${row.count} is not a positive integer`;
    }
    if (row.itemId !== null && row.currencyId === null) {
      ingredients.push({ kind: "item", itemId: row.itemId, count: row.count });
    } else if (row.currencyId !== null && row.itemId === null) {
      ingredients.push({
        kind: "currency",
        currencyId: row.currencyId,
        count: row.count,
      });
    } else {
      return "ingredient is not exactly one of item/currency";
    }
  }
  return ingredients;
}

function groupBy<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const row of rows) {
    const list = out.get(key(row)) ?? [];
    list.push(row);
    out.set(key(row), list);
  }
  return out;
}

/**
 * Parse one `exchange_recipes.inputs`/`outputs` JSON array. Canonical
 * shape (no ingestion writes this table
 * yet, so this is the contract a future curated import must follow):
 *
 *   [{ "kind": "currency", "currencyId": "laurel", "count": 1 },
 *    { "kind": "item", "itemId": 12345, "count": 2 }]
 *
 * `count` may be fractional on the output side (average yields).
 */
function parseExchangeAmounts(
  value: unknown,
  knownItems: ReadonlySet<number>,
): ExchangeAmount[] | string {
  if (!Array.isArray(value) || value.length === 0) {
    return "inputs/outputs must be a non-empty array";
  }
  const amounts: ExchangeAmount[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) {
      return "entry is not an object";
    }
    const record = entry as Record<string, unknown>;
    const count = record.count;
    if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) {
      return `count ${String(count)} is not a positive number`;
    }
    const amount = rationalFromDecimal(String(count));
    if (record.kind === "item") {
      const itemId = record.itemId;
      if (typeof itemId !== "number" || !knownItems.has(itemId)) {
        return `unknown item id ${String(itemId)}`;
      }
      amounts.push({ kind: "item", itemId, amount });
    } else if (record.kind === "currency") {
      const currencyId = record.currencyId;
      if (typeof currencyId !== "string" || currencyId.length === 0) {
        return "currency entry without a currencyId slug";
      }
      amounts.push({ kind: "currency", currencyId, amount });
    } else {
      return `unknown entry kind ${String(record.kind)}`;
    }
  }
  return amounts;
}

export async function loadCatalog(
  db: Db,
  snapshotAt: Date,
  options: LoadCatalogOptions = {},
): Promise<CatalogSnapshot> {
  return db.transaction(
    async (tx) => {
      const diagnostics: CatalogDiagnostics = {
        invalidRecipes: [],
        invalidForgeRecipes: [],
        invalidVendorOffers: [],
        invalidExchangeRecipes: [],
        invalidContainerDropIds: [],
        invalidSalvageEntryIds: [],
        ignoredNonTradablePrices: 0,
        unknownCurrencyIds: [],
      };
      const referencedCurrencies = new Set<string>();

      const itemRows = await tx
        .select({
          id: items.id,
          name: items.name,
          type: items.type,
          rarity: items.rarity,
          vendorValue: items.vendorValue,
          tradable: items.tradable,
          details: items.details,
        })
        .from(items)
        .orderBy(asc(items.id));
      const itemMap = new Map<number, CatalogItem>(
        itemRows.map((row) => [row.id, row]),
      );

      const currencyRows = await tx
        .select({ id: currencies.id })
        .from(currencies);
      const knownCurrencies = new Set(currencyRows.map((row) => row.id));

      // Prices: only tradable items get a TP quote. A price row for a
      // non-tradable item is stale (the item left the TP); using it
      // would fabricate buy/sell branches for account-bound items.
      const priceRows = await tx
        .select()
        .from(pricesCurrent)
        .orderBy(asc(pricesCurrent.itemId));
      const prices = new Map<number, PriceQuote>();
      let oldest: Date | null = null;
      let newest: Date | null = null;
      let priceCount = 0;
      for (const row of priceRows) {
        const item = itemMap.get(row.itemId);
        if (!item) continue; // FK makes this unreachable; stay total.
        if (!item.tradable) {
          diagnostics.ignoredNonTradablePrices++;
          continue;
        }
        prices.set(row.itemId, {
          buyPrice: row.buyPrice === null ? null : BigInt(row.buyPrice),
          sellPrice: row.sellPrice === null ? null : BigInt(row.sellPrice),
          buyQuantity: row.buyQuantity,
          sellQuantity: row.sellQuantity,
          vendorValue: BigInt(item.vendorValue),
        });
        priceCount++;
        if (oldest === null || row.updatedAt < oldest) oldest = row.updatedAt;
        if (newest === null || row.updatedAt > newest) newest = row.updatedAt;
      }
      // Tradable items without a price row still carry vendor value.
      for (const item of itemRows) {
        if (item.tradable && !prices.has(item.id)) {
          prices.set(item.id, { vendorValue: BigInt(item.vendorValue) });
        }
      }

      const recipeRows = await tx
        .select()
        .from(recipes)
        .orderBy(asc(recipes.id));
      const recipeIngredientRows = await tx
        .select()
        .from(recipeIngredients)
        .orderBy(
          asc(recipeIngredients.recipeId),
          asc(recipeIngredients.position),
        );
      const ingredientsByRecipe = groupBy(
        recipeIngredientRows,
        (row) => row.recipeId,
      );
      const coreRecipes: Recipe[] = [];
      for (const row of recipeRows) {
        if (!isPositiveInt(row.outputCount)) {
          diagnostics.invalidRecipes.push({
            id: row.id,
            reason: `output_count ${row.outputCount} is not positive`,
          });
          continue;
        }
        const ingredients = toIngredients(
          ingredientsByRecipe.get(row.id) ?? [],
        );
        if (typeof ingredients === "string") {
          diagnostics.invalidRecipes.push({ id: row.id, reason: ingredients });
          continue;
        }
        for (const ingredient of ingredients) {
          if (ingredient.kind === "currency") {
            referencedCurrencies.add(ingredient.currencyId);
          }
        }
        coreRecipes.push({
          id: row.id,
          outputItemId: row.outputItemId,
          outputCount: row.outputCount,
          ingredients,
          disciplines: row.disciplines,
          minRating: row.minRating,
          // GW2 API recipe flags. Anonymous materialization assumes
          // every recipe/discipline is available (core only gates when
          // a UserContext supplies unlocks/ratings); per-user gating
          // is request-time work, not materialization.
          requiresUnlock: row.flags.includes("LearnedFromItem"),
          timeGated: row.flags.includes("TimeGated"),
        });
      }

      const forgeRows = await tx
        .select()
        .from(forgeRecipes)
        .orderBy(asc(forgeRecipes.id));
      const forgeIngredientRows = await tx
        .select()
        .from(forgeIngredients)
        .orderBy(
          asc(forgeIngredients.forgeRecipeId),
          asc(forgeIngredients.position),
        );
      const ingredientsByForge = groupBy(
        forgeIngredientRows,
        (row) => row.forgeRecipeId,
      );
      const coreForgeRecipes: ForgeRecipe[] = [];
      for (const row of forgeRows) {
        if (!isPositiveInt(row.outputCount)) {
          diagnostics.invalidForgeRecipes.push({
            id: row.id,
            reason: `output_count ${row.outputCount} is not positive`,
          });
          continue;
        }
        const ingredients = toIngredients(ingredientsByForge.get(row.id) ?? []);
        if (typeof ingredients === "string") {
          diagnostics.invalidForgeRecipes.push({
            id: row.id,
            reason: ingredients,
          });
          continue;
        }
        for (const ingredient of ingredients) {
          if (ingredient.kind === "currency") {
            referencedCurrencies.add(ingredient.currencyId);
          }
        }
        coreForgeRecipes.push({
          id: row.id,
          outputItemId: row.outputItemId,
          outputCount: row.outputCount,
          ingredients,
        });
      }

      const vendorRows = await tx
        .select()
        .from(vendorOffers)
        .orderBy(asc(vendorOffers.id));
      const vendorOfferRows: { id: number; offer: VendorOffer }[] = [];
      for (const row of vendorRows) {
        // currency_id is nullable in the schema, but a vendor price
        // without a currency is uninterpretable — guessing "coin"
        // would understate account-currency costs. Skip and report.
        if (row.currencyId === null) {
          diagnostics.invalidVendorOffers.push({
            id: row.id,
            reason: "currency_id is null",
          });
          continue;
        }
        if (!Number.isSafeInteger(row.costAmount) || row.costAmount < 0) {
          diagnostics.invalidVendorOffers.push({
            id: row.id,
            reason: `cost_amount ${row.costAmount} is invalid`,
          });
          continue;
        }
        if (!isPositiveInt(row.quantity)) {
          diagnostics.invalidVendorOffers.push({
            id: row.id,
            reason: `quantity ${row.quantity} is not positive`,
          });
          continue;
        }
        referencedCurrencies.add(row.currencyId);
        vendorOfferRows.push({
          id: row.id,
          offer: {
            itemId: row.itemId,
            currencyId: row.currencyId,
            costAmount: row.costAmount,
            quantity: row.quantity,
            ...(row.vendorName ? { vendorName: row.vendorName } : {}),
          },
        });
      }

      const exchangeRecipeRows = await tx
        .select()
        .from(exchangeRecipes)
        .orderBy(asc(exchangeRecipes.id));
      const parsedExchangeRecipes: ParsedExchangeRecipe[] = [];
      for (const row of exchangeRecipeRows) {
        const inputs = parseExchangeAmounts(
          row.inputs,
          new Set(itemMap.keys()),
        );
        const outputs =
          typeof inputs === "string"
            ? inputs
            : parseExchangeAmounts(row.outputs, new Set(itemMap.keys()));
        if (typeof inputs === "string" || typeof outputs === "string") {
          diagnostics.invalidExchangeRecipes.push({
            id: row.id,
            reason: typeof inputs === "string" ? inputs : (outputs as string),
          });
          continue;
        }
        for (const amount of [...inputs, ...outputs]) {
          if (amount.kind === "currency") {
            referencedCurrencies.add(amount.currencyId);
          }
        }
        parsedExchangeRecipes.push({
          id: row.id,
          name: row.name,
          inputs,
          outputs,
          source: row.source,
        });
      }

      const exchangeQuotes = new Map<string, ExchangeQuote>();
      for (const pair of ["gems_to_gold", "gold_to_gems"]) {
        const rows = await tx
          .select()
          .from(exchangeRates)
          .where(eq(exchangeRates.pair, pair))
          .orderBy(desc(exchangeRates.recordedAt), desc(exchangeRates.id))
          .limit(1);
        const row = rows[0];
        if (row && Number.isFinite(row.coinsPerGem) && row.coinsPerGem > 0) {
          exchangeQuotes.set(pair, {
            pair,
            quantity: row.quantity,
            coinsPerGem: row.coinsPerGem,
            recordedAt: row.recordedAt,
          });
        }
      }

      let containerDropRows: ContainerDropRow[] = [];
      let containerContentRows: ContainerContentRow[] = [];
      let salvageEntryRows: SalvageEntryRow[] = [];
      if (options.includeEvData) {
        containerDropRows = await tx
          .select()
          .from(containerDrops)
          .orderBy(asc(containerDrops.id));
        for (const row of containerDropRows) {
          if (row.currencyId) referencedCurrencies.add(row.currencyId);
          const targetOk =
            (row.dropItemId !== null) !== (row.currencyId !== null);
          if (
            !targetOk ||
            !Number.isFinite(row.averageCount) ||
            row.averageCount <= 0
          ) {
            diagnostics.invalidContainerDropIds.push(row.id);
          }
        }
        containerContentRows = await tx
          .select()
          .from(containerContents)
          .orderBy(asc(containerContents.id));
        salvageEntryRows = await tx
          .select()
          .from(salvageEntries)
          .orderBy(asc(salvageEntries.id));
        for (const row of salvageEntryRows) {
          const targetOk =
            row.itemId !== null || row.itemType !== null || row.rarity !== null;
          if (
            !targetOk ||
            !Number.isFinite(row.averageCount) ||
            row.averageCount <= 0
          ) {
            diagnostics.invalidSalvageEntryIds.push(row.id);
          }
        }
      }

      const deltaReference = new Map<
        number,
        { sellPrice: number; bucketStart: Date }
      >();
      if (options.includeDeltaHistory) {
        const target = new Date(snapshotAt.getTime() - 7 * DAY_MS);
        const windowStart = new Date(target.getTime() - 7 * DAY_MS);
        const result = (await tx.execute(sql`
          SELECT DISTINCT ON (item_id)
            item_id, sell_price, bucket_start
          FROM price_history
          WHERE resolution = 'daily'
            AND sell_price IS NOT NULL AND sell_price > 0
            AND bucket_start <= ${target.toISOString()}::timestamptz
            AND bucket_start >= ${windowStart.toISOString()}::timestamptz
          ORDER BY item_id, bucket_start DESC
        `)) as {
          rows: {
            item_id: number;
            sell_price: number;
            bucket_start: unknown;
          }[];
        };
        for (const row of result.rows) {
          const bucketStart = parseDate(row.bucket_start);
          if (bucketStart) {
            deltaReference.set(row.item_id, {
              sellPrice: row.sell_price,
              bucketStart,
            });
          }
        }
      }

      const cycleRows = await tx
        .select({ value: appState.value })
        .from(appState)
        .where(eq(appState.key, "prices_last_full_cycle_at"))
        .limit(1);
      const pricesLastFullCycleAt =
        typeof cycleRows[0]?.value === "string"
          ? parseDate(cycleRows[0].value)
          : null;

      diagnostics.unknownCurrencyIds = [...referencedCurrencies]
        .filter((id) => !knownCurrencies.has(id))
        .sort();

      return {
        snapshotAt,
        items: itemMap,
        itemIds: itemRows.map((row) => row.id),
        catalog: {
          prices,
          recipes: coreRecipes,
          forgeRecipes: coreForgeRecipes,
          vendorOffers: vendorOfferRows.map((row) => row.offer),
        },
        vendorOfferRows,
        containerDrops: containerDropRows,
        containerContents: containerContentRows,
        salvageEntries: salvageEntryRows,
        exchangeRecipes: parsedExchangeRecipes,
        exchangeQuotes,
        deltaReference,
        pricesLastFullCycleAt,
        priceRange:
          oldest !== null && newest !== null
            ? { oldest, newest, count: priceCount }
            : null,
        diagnostics,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
