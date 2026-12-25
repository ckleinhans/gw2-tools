import {
  add,
  containerExpectedValue,
  contentsCompleteness,
  drop,
  guaranteedYieldObservations,
  resolveYields,
  gemExchangeSpread,
  gemQuoteFromApi,
  mul,
  rationalFromInt,
  rationalToNumber,
  salvageExpectedValue,
  sub,
  type ExpectedDrop,
  type Rational,
} from "@gw2-tools/core";
import {
  containerContents,
  containerDrops,
  currencies,
  exchangeRates,
  exchangeRecipes,
  forgeIngredients,
  forgeRecipes,
  salvageEntries,
  vendorOffers,
  type Db,
} from "@gw2-tools/db";
import { asc, desc, inArray } from "drizzle-orm";
import { z } from "zod";

import type {
  ContainerRow,
  DropDetail,
  ExchangeData,
  ExchangeRecipeRow,
  ForgeRow,
  GemQuoteDto,
  SalvageRow,
  ToolPage,
  VendorRouteRow,
} from "@/lib/tool-types";
import {
  copperDto,
  currencyValueFn,
  getComputeMetadata,
  loadItemValues,
  type ItemValue,
} from "@/server/tool-values";

/**
 * Expected-value tool tables (bags / salvage / deterministic forge)
 * and the exchange overview.
 *
 * Drop groups come from wiki/curated rows; EV aggregation is core
 * math (`containerExpectedValue`, `salvageExpectedValue`) over the
 * materialized item valuations (sell net, else vendor value, else
 * replacement cost — same convention as the worker's EV rankings).
 * Groups with unpriced drops are shown as incomplete with a null
 * profit instead of being silently understated or hidden.
 *
 * Yield observations from every source resolve to one canonical
 * yield per drop/result (core `resolveYields`), so wiki and curated
 * rows describing the same drop never double-count. Guaranteed
 * container contents with an exact quantity count as yields;
 * Chance/Choice contents only flag that EV may be partial.
 *
 * Known data gaps, surfaced in the UI rather than papered over:
 * - `exchange_recipes` likewise has no ingestion yet.
 * - Kit uses come from `items.details.charges`; unknown charges make
 *   net salvage value uncomputable (gross EV still shows).
 * - Forge chance outcomes (precursor gamble) have no schema
 *   representation; the calculator uses published research rates.
 */

/** Safety cap on drop rows scanned per request (wiki groups are small). */
const MAX_DROP_ROWS = 20_000;

function paginate<T>(rows: T[], limit: number, offset: number): ToolPage<T> {
  return {
    rows: rows.slice(offset, offset + limit),
    total: rows.length,
    limit,
    offset,
  };
}

function matches(q: string, ...names: (string | null | undefined)[]): boolean {
  if (!q) return true;
  const needle = q.trim().toLowerCase();
  return names.some((name) => name?.toLowerCase().includes(needle));
}

interface DropInput {
  itemId: number | null;
  currencyId: string | null;
  averageCount: number;
  sampleSize: number | null;
  source: string;
  observedAt: Date | null;
  method: string | null;
}

interface ResolvedDropInput extends DropInput {
  sources: string[];
  confidence: DropDetail["confidence"];
  stale: boolean;
}

function resolveDropInputs(rows: DropInput[], now: Date): ResolvedDropInput[] {
  const resolved = resolveYields(
    rows,
    (row) =>
      row.itemId !== null ? `item:${row.itemId}` : `currency:${row.currencyId}`,
    { now },
  );
  return [...resolved.values()].map((entry) => ({
    ...entry.winner,
    sources: entry.sources,
    confidence: entry.confidence,
    stale: entry.stale,
  }));
}

const CONFIDENCE_RANK = { unknown: 0, low: 1, medium: 2, high: 3 } as const;

function weakestConfidence(
  rows: ResolvedDropInput[],
): DropDetail["confidence"] {
  let weakest: DropDetail["confidence"] = "high";
  for (const row of rows) {
    if (CONFIDENCE_RANK[row.confidence] < CONFIDENCE_RANK[weakest]) {
      weakest = row.confidence;
    }
  }
  return rows.length > 0 ? weakest : "unknown";
}

function toExpectedDrops(rows: DropInput[]): ExpectedDrop[] {
  return rows
    .filter((row) => row.itemId !== null || row.currencyId !== null)
    .map((row) =>
      drop(
        row.itemId !== null
          ? { itemId: row.itemId }
          : { currencyId: row.currencyId! },
        String(row.averageCount),
        {
          ...(row.sampleSize !== null ? { sampleSize: row.sampleSize } : {}),
          source: row.source,
        },
      ),
    );
}

function dropDetails(
  rows: ResolvedDropInput[],
  contributions: { value: Rational | null }[],
  values: Map<number, ItemValue>,
  currencyInfo: Map<string, { name: string; icon: string | null }>,
): DropDetail[] {
  return rows.map((row, index) => ({
    itemId: row.itemId,
    itemName:
      row.itemId !== null ? (values.get(row.itemId)?.name ?? null) : null,
    itemIcon:
      row.itemId !== null ? (values.get(row.itemId)?.icon ?? null) : null,
    itemRarity:
      row.itemId !== null ? (values.get(row.itemId)?.rarity ?? null) : null,
    currencyId: row.currencyId,
    currencyName:
      row.currencyId !== null
        ? (currencyInfo.get(row.currencyId)?.name ?? null)
        : null,
    currencyIcon:
      row.currencyId !== null
        ? (currencyInfo.get(row.currencyId)?.icon ?? null)
        : null,
    averageCount: row.averageCount,
    sampleSize: row.sampleSize,
    source: row.source,
    sources: row.sources,
    confidence: row.confidence,
    stale: row.stale,
    observedAt: row.observedAt?.toISOString() ?? null,
    valueCopper: copperDto(contributions[index]?.value),
  }));
}

async function loadCurrencyInfo(
  db: Db,
): Promise<Map<string, { name: string; icon: string | null }>> {
  const rows = await db
    .select({ id: currencies.id, name: currencies.name, icon: currencies.icon })
    .from(currencies);
  return new Map(rows.map((row) => [row.id, row]));
}

function minSample(rows: DropInput[]): number | null {
  const samples = rows
    .map((row) => row.sampleSize)
    .filter((value): value is number => value !== null);
  return samples.length > 0 ? Math.min(...samples) : null;
}

// --- Bags (containers) --------------------------------------------------------

export type ContainerSort = "profit" | "ev" | "name";

export interface ContainerParams {
  q: string;
  profitableOnly?: boolean;
  sort: ContainerSort;
  limit: number;
  offset: number;
}

export async function listContainers(
  db: Db | null,
  params: ContainerParams,
): Promise<ToolPage<ContainerRow>> {
  if (!db)
    return {
      rows: [],
      total: 0,
      limit: params.limit,
      offset: params.offset,
      datasetEmpty: true,
    };
  const [dropRows, contentRows, metadata, currencyInfo] = await Promise.all([
    db
      .select()
      .from(containerDrops)
      .orderBy(asc(containerDrops.containerItemId), asc(containerDrops.id))
      .limit(MAX_DROP_ROWS),
    db
      .select()
      .from(containerContents)
      .orderBy(
        asc(containerContents.containerItemId),
        asc(containerContents.id),
      )
      .limit(MAX_DROP_ROWS * 4),
    getComputeMetadata(db),
    loadCurrencyInfo(db),
  ]);
  const groups = new Map<
    number,
    { containerItemId: number; rows: DropInput[] }
  >();
  const addObservation = (containerItemId: number, row: DropInput) => {
    const group = groups.get(containerItemId) ?? {
      containerItemId,
      rows: [],
    };
    group.rows.push(row);
    groups.set(containerItemId, group);
  };
  for (const row of dropRows) {
    addObservation(row.containerItemId, {
      itemId: row.dropItemId,
      currencyId: row.currencyId,
      averageCount: row.averageCount,
      sampleSize: row.sampleSize,
      source: row.source,
      observedAt: row.observedAt,
      method: row.method,
    });
  }
  for (const row of guaranteedYieldObservations(contentRows)) {
    addObservation(row.containerItemId, {
      itemId: row.dropItemId,
      currencyId: row.currencyId,
      averageCount: row.averageCount,
      sampleSize: row.sampleSize,
      source: row.source,
      observedAt: null,
      method: row.method ?? null,
    });
  }
  const contentsByContainer = new Map<number, typeof contentRows>();
  for (const row of contentRows) {
    const list = contentsByContainer.get(row.containerItemId) ?? [];
    list.push(row);
    contentsByContainer.set(row.containerItemId, list);
  }
  const itemIds = new Set<number>();
  for (const group of groups.values()) {
    itemIds.add(group.containerItemId);
    for (const row of group.rows)
      if (row.itemId !== null) itemIds.add(row.itemId);
  }
  const values = await loadItemValues(db, [...itemIds]);
  const itemValue = (itemId: number) => values.get(itemId)?.dropValue ?? null;
  const currencyValue = currencyValueFn(metadata);

  const rows: ContainerRow[] = [];
  for (const group of groups.values()) {
    const container = values.get(group.containerItemId);
    if (!matches(params.q, container?.name)) continue;
    // Unbuyable: no acquisition price (or a zero one). Profit is
    // null (dash) and sorts last; EV still shows. Treating cost as
    // zero made unbuyable bags top the profit ranking at full EV.
    const rawCost = container?.acquisitionCost ?? null;
    const cost = rawCost !== null && rawCost.numerator > 0n ? rawCost : null;
    const resolvedRows = resolveDropInputs(group.rows, new Date());
    const completeness = contentsCompleteness(
      contentsByContainer.get(group.containerItemId) ?? [],
      new Set(
        resolvedRows.map((row) =>
          row.itemId !== null
            ? `item:${row.itemId}`
            : `currency:${row.currencyId}`,
        ),
      ),
    );
    const sources = [
      ...new Set(resolvedRows.flatMap((row) => row.sources)),
    ].sort();
    const ev = containerExpectedValue(
      toExpectedDrops(resolvedRows),
      itemValue,
      {
        currencyValue,
        ...(cost !== null ? { containerCost: cost } : {}),
      },
    );
    const incomplete = ev.unpriced.length > 0;
    rows.push({
      containerItemId: group.containerItemId,
      name: container?.name ?? `Item ${group.containerItemId}`,
      icon: container?.icon ?? null,
      rarity: container?.rarity ?? null,
      source: sources.join(", "),
      sources,
      confidence: weakestConfidence(resolvedRows),
      stale: resolvedRows.some((row) => row.stale),
      missingYieldContents: completeness.missingYieldContents,
      unlistedYieldDrops: completeness.unlistedYieldDrops,
      expectedValue: copperDto(ev.expectedValue) ?? 0,
      containerCost: copperDto(cost),
      profit: incomplete ? null : copperDto(ev.profitVsBuy),
      unpricedDrops: ev.unpriced.length,
      minSampleSize: minSample(resolvedRows),
      drops: dropDetails(resolvedRows, ev.contributions, values, currencyInfo),
    });
  }
  const filtered = params.profitableOnly
    ? rows.filter((row) => row.profit !== null && row.profit > 0)
    : rows;
  filtered.sort((a, b) =>
    params.sort === "name"
      ? a.name.localeCompare(b.name) || a.containerItemId - b.containerItemId
      : params.sort === "ev"
        ? b.expectedValue - a.expectedValue ||
          a.containerItemId - b.containerItemId
        : (b.profit ?? Number.NEGATIVE_INFINITY) -
            (a.profit ?? Number.NEGATIVE_INFINITY) ||
          a.containerItemId - b.containerItemId,
  );
  return {
    ...paginate(filtered, params.limit, params.offset),
    datasetEmpty: groups.size === 0,
  };
}

// --- Salvage ------------------------------------------------------------------

export type SalvageSort = "profit" | "net" | "ev" | "name";

export interface SalvageParams {
  q: string;
  rarity?: string;
  profitableOnly?: boolean;
  sort: SalvageSort;
  limit: number;
  offset: number;
}

export interface SalvageData extends ToolPage<SalvageRow> {
  /** True when salvage_entries has no rows at all (no ingestion yet). */
  datasetEmpty: boolean;
}

export async function listSalvage(
  db: Db | null,
  params: SalvageParams,
): Promise<SalvageData> {
  const empty: SalvageData = {
    rows: [],
    total: 0,
    limit: params.limit,
    offset: params.offset,
    datasetEmpty: true,
  };
  if (!db) return empty;
  const [entryRows, metadata, currencyInfo] = await Promise.all([
    db
      .select()
      .from(salvageEntries)
      .orderBy(asc(salvageEntries.id))
      .limit(MAX_DROP_ROWS),
    getComputeMetadata(db),
    loadCurrencyInfo(db),
  ]);
  if (entryRows.length === 0) return empty;

  interface Group {
    itemId: number | null;
    itemType: string | null;
    rarity: string | null;
    kitItemId: number | null;
    rows: DropInput[];
  }
  const groups = new Map<string, Group>();
  for (const row of entryRows) {
    const key = JSON.stringify([
      row.itemId,
      row.itemType,
      row.rarity,
      row.kitItemId,
    ]);
    const group = groups.get(key) ?? {
      itemId: row.itemId,
      itemType: row.itemType,
      rarity: row.rarity,
      kitItemId: row.kitItemId,
      rows: [],
    };
    group.rows.push({
      itemId: row.resultItemId,
      currencyId: null,
      averageCount: row.averageCount,
      sampleSize: row.sampleSize,
      source: row.source,
      observedAt: row.observedAt,
      method: row.method,
    });
    groups.set(key, group);
  }
  const itemIds = new Set<number>();
  for (const group of groups.values()) {
    if (group.itemId !== null) itemIds.add(group.itemId);
    if (group.kitItemId !== null) itemIds.add(group.kitItemId);
    for (const row of group.rows)
      if (row.itemId !== null) itemIds.add(row.itemId);
  }
  const values = await loadItemValues(db, [...itemIds]);
  const itemValue = (itemId: number) => values.get(itemId)?.dropValue ?? null;
  const currencyValue = currencyValueFn(metadata);

  const rows: SalvageRow[] = [];
  for (const group of groups.values()) {
    const item = group.itemId !== null ? values.get(group.itemId) : undefined;
    const kit =
      group.kitItemId !== null ? values.get(group.kitItemId) : undefined;
    const rarity = group.rarity ?? item?.rarity ?? null;
    if (params.rarity && rarity !== params.rarity) continue;
    if (
      !matches(
        params.q,
        item?.name,
        kit?.name,
        group.itemType,
        ...group.rows.map((row) =>
          row.itemId !== null ? values.get(row.itemId)?.name : null,
        ),
      )
    ) {
      continue;
    }
    const resolvedRows = resolveDropInputs(group.rows, new Date());
    const sources = [
      ...new Set(resolvedRows.flatMap((row) => row.sources)),
    ].sort();
    const drops = toExpectedDrops(resolvedRows);
    const charges = kit?.details?.charges;
    const kitCost = kit?.acquisitionCost ?? null;
    let note: string | null = null;
    let expectedValue: Rational;
    let kitCostPerUse: Rational | null = null;
    let netValue: Rational | null = null;
    let unpriced = 0;
    let contributions: { value: Rational | null }[];
    if (
      group.kitItemId !== null &&
      kitCost !== null &&
      typeof charges === "number" &&
      Number.isSafeInteger(charges) &&
      charges > 0
    ) {
      const ev = salvageExpectedValue(
        drops,
        itemValue,
        { kitCost, uses: charges },
        { currencyValue },
      );
      expectedValue = ev.expectedValue;
      kitCostPerUse = ev.kitCostPerUse;
      netValue = ev.netValue;
      unpriced = ev.unpriced.length;
      contributions = ev.contributions;
    } else {
      // Gross EV only: kit cost per use is not computable from data.
      note =
        group.kitItemId === null
          ? "No salvage kit recorded for this group; kit cost not included."
          : kitCost === null
            ? "Kit cost is unpriced; kit cost not included."
            : "Kit uses (charges) unknown; kit cost not included.";
      const ev = containerExpectedValue(drops, itemValue, { currencyValue });
      expectedValue = ev.expectedValue;
      unpriced = ev.unpriced.length;
      contributions = ev.contributions;
    }
    const rawItemCost = item?.acquisitionCost ?? null;
    const itemCost =
      rawItemCost !== null && rawItemCost.numerator > 0n ? rawItemCost : null;
    const profit =
      netValue !== null && itemCost !== null && unpriced === 0
        ? sub(netValue, itemCost)
        : null;
    if (group.itemId === null && note === null) {
      note =
        "Generic type/rarity group; compare net value against the specific item's cost.";
    }
    rows.push({
      itemId: group.itemId,
      itemName: item?.name ?? null,
      itemIcon: item?.icon ?? null,
      itemType: group.itemType ?? item?.type ?? null,
      rarity,
      kitItemId: group.kitItemId,
      kitName: kit?.name ?? null,
      kitIcon: kit?.icon ?? null,
      kitRarity: kit?.rarity ?? null,
      source: sources.join(", "),
      sources,
      confidence: weakestConfidence(resolvedRows),
      stale: resolvedRows.some((row) => row.stale),
      expectedValue: copperDto(expectedValue) ?? 0,
      kitCostPerUse: copperDto(kitCostPerUse),
      netValue: copperDto(netValue),
      itemCost: copperDto(itemCost),
      profit: copperDto(profit),
      unpricedDrops: unpriced,
      minSampleSize: minSample(resolvedRows),
      note,
      drops: dropDetails(resolvedRows, contributions, values, currencyInfo),
    });
  }
  const filtered = params.profitableOnly
    ? rows.filter((row) => row.profit !== null && row.profit > 0)
    : rows;
  const byNullableDesc =
    (pick: (row: SalvageRow) => number | null) =>
    (a: SalvageRow, b: SalvageRow) =>
      (pick(b) ?? Number.NEGATIVE_INFINITY) -
      (pick(a) ?? Number.NEGATIVE_INFINITY);
  filtered.sort(
    params.sort === "name"
      ? (a, b) =>
          (a.itemName ?? a.itemType ?? "").localeCompare(
            b.itemName ?? b.itemType ?? "",
          )
      : params.sort === "ev"
        ? (a, b) => b.expectedValue - a.expectedValue
        : params.sort === "net"
          ? byNullableDesc((row) => row.netValue)
          : byNullableDesc((row) => row.profit),
  );
  return {
    ...paginate(filtered, params.limit, params.offset),
    datasetEmpty: false,
  };
}

// --- Forge (deterministic) ------------------------------------------------------

export type ForgeSort = "profit" | "name" | "cost";

export interface ForgeParams {
  q: string;
  profitableOnly?: boolean;
  sort: ForgeSort;
  limit: number;
  offset: number;
}

export async function listForge(
  db: Db | null,
  params: ForgeParams,
): Promise<ToolPage<ForgeRow>> {
  if (!db)
    return {
      rows: [],
      total: 0,
      limit: params.limit,
      offset: params.offset,
      datasetEmpty: true,
    };
  const [recipeRows, metadata, currencyInfo] = await Promise.all([
    db.select().from(forgeRecipes).orderBy(asc(forgeRecipes.id)).limit(5_000),
    getComputeMetadata(db),
    loadCurrencyInfo(db),
  ]);
  if (recipeRows.length === 0) {
    return {
      rows: [],
      total: 0,
      limit: params.limit,
      offset: params.offset,
      datasetEmpty: true,
    };
  }
  const ingredientRows = await db
    .select()
    .from(forgeIngredients)
    .where(
      inArray(
        forgeIngredients.forgeRecipeId,
        recipeRows.map((row) => row.id),
      ),
    )
    .orderBy(
      asc(forgeIngredients.forgeRecipeId),
      asc(forgeIngredients.position),
    );
  const itemIds = new Set<number>();
  for (const row of recipeRows) itemIds.add(row.outputItemId);
  for (const row of ingredientRows)
    if (row.itemId !== null) itemIds.add(row.itemId);
  const values = await loadItemValues(db, [...itemIds]);
  const currencyValue = currencyValueFn(metadata);
  const ingredientsByRecipe = new Map<number, typeof ingredientRows>();
  for (const row of ingredientRows) {
    const list = ingredientsByRecipe.get(row.forgeRecipeId) ?? [];
    list.push(row);
    ingredientsByRecipe.set(row.forgeRecipeId, list);
  }

  const rows: ForgeRow[] = [];
  for (const recipe of recipeRows) {
    const output = values.get(recipe.outputItemId);
    if (!matches(params.q, output?.name)) continue;
    const ingredients = ingredientsByRecipe.get(recipe.id) ?? [];
    let batchCostTotal = rationalFromInt(0);
    let batchCostKnown = true;
    let note: string | null = null;
    for (const ingredient of ingredients) {
      const unit =
        ingredient.itemId !== null
          ? (values.get(ingredient.itemId)?.acquisitionCost ?? null)
          : ingredient.currencyId !== null
            ? currencyValue(ingredient.currencyId)
            : null;
      if (unit === null) {
        batchCostKnown = false;
        note = "An ingredient is unpriced, so batch cost is unknown.";
        break;
      }
      batchCostTotal = add(
        batchCostTotal,
        mul(unit, rationalFromInt(ingredient.count)),
      );
    }
    const batchCost = batchCostKnown ? batchCostTotal : null;
    const batchSellValue =
      output?.sellNet != null
        ? mul(output.sellNet, rationalFromInt(recipe.outputCount))
        : null;
    if (batchSellValue === null && note === null) {
      note = "Output has no sell listing, so sell value is unknown.";
    }
    rows.push({
      forgeRecipeId: recipe.id,
      outputItemId: recipe.outputItemId,
      outputName: output?.name ?? `Item ${recipe.outputItemId}`,
      outputIcon: output?.icon ?? null,
      outputRarity: output?.rarity ?? null,
      outputCount: recipe.outputCount,
      source: recipe.source,
      notes: recipe.notes,
      ingredients: ingredients.map((ingredient) => ({
        itemId: ingredient.itemId,
        itemName:
          ingredient.itemId !== null
            ? (values.get(ingredient.itemId)?.name ?? null)
            : null,
        itemIcon:
          ingredient.itemId !== null
            ? (values.get(ingredient.itemId)?.icon ?? null)
            : null,
        itemRarity:
          ingredient.itemId !== null
            ? (values.get(ingredient.itemId)?.rarity ?? null)
            : null,
        currencyId: ingredient.currencyId,
        currencyName:
          ingredient.currencyId !== null
            ? (currencyInfo.get(ingredient.currencyId)?.name ?? null)
            : null,
        currencyIcon:
          ingredient.currencyId !== null
            ? (currencyInfo.get(ingredient.currencyId)?.icon ?? null)
            : null,
        count: ingredient.count,
      })),
      batchCost: copperDto(batchCost),
      batchSellValue: copperDto(batchSellValue),
      profit:
        batchCost !== null && batchSellValue !== null
          ? copperDto(sub(batchSellValue, batchCost))
          : null,
      note,
    });
  }
  const filtered = params.profitableOnly
    ? rows.filter((row) => row.profit !== null && row.profit > 0)
    : rows;
  filtered.sort((a, b) =>
    params.sort === "name"
      ? a.outputName.localeCompare(b.outputName) ||
        a.forgeRecipeId - b.forgeRecipeId
      : params.sort === "cost"
        ? (a.batchCost ?? Number.POSITIVE_INFINITY) -
          (b.batchCost ?? Number.POSITIVE_INFINITY)
        : (b.profit ?? Number.NEGATIVE_INFINITY) -
            (a.profit ?? Number.NEGATIVE_INFINITY) ||
          a.forgeRecipeId - b.forgeRecipeId,
  );
  return {
    ...paginate(filtered, params.limit, params.offset),
    datasetEmpty: false,
  };
}

// --- Exchange -------------------------------------------------------------------

const exchangeAmountSchema = z.array(
  z.object({
    kind: z.enum(["item", "currency"]),
    itemId: z.number().int().optional(),
    currencyId: z.string().optional(),
    count: z.number(),
  }),
);

function humanizeVia(via: string | null): string | null {
  if (!via) return null;
  if (via === "definition") return "Definition (coin is copper)";
  if (via === "exchange:gems_to_gold") return "Gem exchange (selling gems)";
  const vendor = /^vendor_offer:\d+(?: \((.*)\))?$/.exec(via);
  if (vendor) return vendor[1] ? `Vendor: ${vendor[1]}` : "Vendor offer";
  const recipe = /^exchange_recipe:\d+(?: \((.*)\))?$/.exec(via);
  if (recipe) return recipe[1] ? `Exchange: ${recipe[1]}` : "Exchange recipe";
  return via;
}

export async function getExchange(db: Db | null): Promise<ExchangeData> {
  const empty: ExchangeData = {
    quotes: [],
    spreadFraction: null,
    currencies: [],
    unpricedCurrencies: [],
    vendorRoutes: [],
    exchangeRecipes: [],
    exchangeRecipesEmpty: true,
  };
  if (!db) return empty;
  const [metadata, currencyRows, offerRows, recipeRows, rateRows] =
    await Promise.all([
      getComputeMetadata(db),
      db.select().from(currencies).orderBy(asc(currencies.name)),
      db
        .select()
        .from(vendorOffers)
        .orderBy(asc(vendorOffers.id))
        .limit(MAX_DROP_ROWS),
      db
        .select()
        .from(exchangeRecipes)
        .orderBy(asc(exchangeRecipes.id))
        .limit(1_000),
      db
        .select()
        .from(exchangeRates)
        .orderBy(desc(exchangeRates.recordedAt), desc(exchangeRates.id))
        .limit(50),
    ]);

  // Latest quote per pair: exchange_rates is authoritative; compute
  // metadata is the fallback when no rate rows exist yet.
  const quoteByPair = new Map<string, GemQuoteDto>();
  for (const row of rateRows) {
    if (row.pair !== "gems_to_gold" && row.pair !== "gold_to_gems") continue;
    if (!quoteByPair.has(row.pair)) {
      quoteByPair.set(row.pair, {
        pair: row.pair,
        coinsPerGem: row.coinsPerGem,
        quantity: row.quantity,
        recordedAt: row.recordedAt.toISOString(),
      });
    }
  }
  for (const [pair, quote] of metadata.exchangeQuotes) {
    if (
      (pair === "gems_to_gold" || pair === "gold_to_gems") &&
      !quoteByPair.has(pair)
    ) {
      quoteByPair.set(pair, { pair, ...quote });
    }
  }
  const quotes = [...quoteByPair.values()].sort((a, b) =>
    a.pair.localeCompare(b.pair),
  );
  const sellQuote = quoteByPair.get("gems_to_gold");
  const buyQuote = quoteByPair.get("gold_to_gems");
  const spreadFraction =
    sellQuote && buyQuote
      ? rationalToNumber(
          gemExchangeSpread(
            gemQuoteFromApi(sellQuote.coinsPerGem),
            gemQuoteFromApi(buyQuote.coinsPerGem),
          ),
        )
      : null;

  const currencyNameById = new Map(
    currencyRows.map((row) => [row.id, row.name]),
  );
  const currencyRowsDto = currencyRows.map((row) => {
    const entry = metadata.currencyValues.get(row.id);
    return {
      currencyId: row.id,
      name: row.name,
      icon: row.icon,
      copperPerUnit: entry ? rationalToNumber(entry.value) : null,
      via: humanizeVia(entry?.via ?? null),
    };
  });
  // Currencies valued in metadata but missing from the table still show.
  for (const [currencyId, entry] of metadata.currencyValues) {
    if (!currencyNameById.has(currencyId)) {
      currencyRowsDto.push({
        currencyId,
        name: currencyId,
        icon: null,
        copperPerUnit: rationalToNumber(entry.value),
        via: humanizeVia(entry.via),
      });
    }
  }
  currencyRowsDto.sort(
    (a, b) => (b.copperPerUnit ?? -1) - (a.copperPerUnit ?? -1),
  );

  // Vendor conversion routes: copper received per currency unit.
  const offerItemIds = [...new Set(offerRows.map((row) => row.itemId))];
  const values = await loadItemValues(db, offerItemIds);
  const vendorRoutes: VendorRouteRow[] = [];
  for (const offer of offerRows) {
    if (
      !offer.currencyId ||
      offer.currencyId === "coin" ||
      offer.costAmount <= 0
    ) {
      continue;
    }
    const item = values.get(offer.itemId);
    const unitValue = item?.dropValue ?? null;
    if (!item || unitValue === null) continue;
    const perUnit =
      (rationalToNumber(unitValue) * offer.quantity) / offer.costAmount;
    if (!Number.isFinite(perUnit) || perUnit <= 0) continue;
    vendorRoutes.push({
      currencyId: offer.currencyId,
      currencyName: currencyNameById.get(offer.currencyId) ?? null,
      currencyIcon:
        currencyRows.find((row) => row.id === offer.currencyId)?.icon ?? null,
      vendorName: offer.vendorName,
      itemId: offer.itemId,
      itemName: item.name,
      itemIcon: item.icon,
      itemRarity: item.rarity,
      costAmount: offer.costAmount,
      quantity: offer.quantity,
      copperPerUnit: perUnit,
      source: offer.source,
    });
  }
  vendorRoutes.sort((a, b) => b.copperPerUnit - a.copperPerUnit);

  // Exchange recipes (none ingested yet; parse defensively).
  const recipeItemIds = new Set<number>();
  const parsedRecipes = recipeRows.map((row) => {
    const inputs = exchangeAmountSchema.safeParse(row.inputs);
    const outputs = exchangeAmountSchema.safeParse(row.outputs);
    for (const side of [inputs, outputs]) {
      if (side.success) {
        for (const amount of side.data) {
          if (amount.itemId !== undefined) recipeItemIds.add(amount.itemId);
        }
      }
    }
    return { row, inputs, outputs };
  });
  const recipeValues = await loadItemValues(db, [...recipeItemIds]);
  const label = (amount: z.infer<typeof exchangeAmountSchema>[number]) =>
    amount.kind === "item"
      ? (recipeValues.get(amount.itemId ?? -1)?.name ?? `Item ${amount.itemId}`)
      : (currencyNameById.get(amount.currencyId ?? "") ??
        amount.currencyId ??
        "currency");
  const amountDto = (amount: z.infer<typeof exchangeAmountSchema>[number]) => ({
    label: label(amount),
    count: amount.count,
    itemId: amount.kind === "item" ? (amount.itemId ?? null) : null,
    itemIcon:
      amount.kind === "item"
        ? (recipeValues.get(amount.itemId ?? -1)?.icon ?? null)
        : null,
    itemRarity:
      amount.kind === "item"
        ? (recipeValues.get(amount.itemId ?? -1)?.rarity ?? null)
        : null,
    currencyIcon:
      amount.kind === "currency"
        ? (currencyRows.find((row) => row.id === amount.currencyId)?.icon ??
          null)
        : null,
  });
  const exchangeRecipeRows: ExchangeRecipeRow[] = parsedRecipes
    .filter((entry) => entry.inputs.success && entry.outputs.success)
    .map((entry) => ({
      id: entry.row.id,
      name: entry.row.name,
      source: entry.row.source,
      inputs: entry.inputs.success ? entry.inputs.data.map(amountDto) : [],
      outputs: entry.outputs.success ? entry.outputs.data.map(amountDto) : [],
    }));

  return {
    quotes,
    spreadFraction,
    currencies: currencyRowsDto,
    unpricedCurrencies: metadata.unpricedCurrencies,
    vendorRoutes: vendorRoutes.slice(0, 50),
    exchangeRecipes: exchangeRecipeRows,
    exchangeRecipesEmpty: recipeRows.length === 0,
  };
}
