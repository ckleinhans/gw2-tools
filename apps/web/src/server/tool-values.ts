import {
  rational,
  rationalFromDecimal,
  rationalFromInt,
  roundCopper,
  copperToNumber,
  netProceeds,
  priceToSell,
  type Rational,
} from "@gw2-tools/core";
import {
  appState,
  computedCosts,
  items,
  pricesCurrent,
  type Db,
} from "@gw2-tools/db";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";

/**
 * Shared valuation helpers for the tool pages.
 *
 * The worker materializes the expensive math (`computed_costs` +
 * compute metadata in `app_state`). Tool pages derive their tables
 * from those materialized values plus current prices; the only
 * per-request core math is bounded EV aggregation over wiki drop
 * groups and the craft-list solver over a bounded catalog closure
 * (see README.md). Nothing here writes.
 */

// --- Compute metadata (currency opportunity costs, gem quotes) ---------------

const rationalStringSchema = z
  .string()
  .regex(/^-?\d+(?:\/\d+)?$/)
  .transform((value): Rational => {
    const [numerator, denominator] = value.split("/");
    return rational(BigInt(numerator!), BigInt(denominator ?? "1"));
  });

const computeMetadataSchema = z
  .object({
    currencyValues: z
      .record(
        z.string(),
        z.object({
          copperPerUnit: rationalStringSchema,
          via: z.string().optional(),
        }),
      )
      .optional(),
    unpricedCurrencies: z.array(z.string()).optional(),
    exchangeQuotes: z
      .record(
        z.string(),
        z.object({
          coinsPerGem: z.number(),
          quantity: z.number(),
          recordedAt: z.string(),
        }),
      )
      .optional(),
  })
  .passthrough();

export interface ComputeMetadata {
  currencyValues: Map<string, { value: Rational; via: string | null }>;
  unpricedCurrencies: string[];
  exchangeQuotes: Map<
    string,
    { coinsPerGem: number; quantity: number; recordedAt: string }
  >;
}

const EMPTY_METADATA: ComputeMetadata = {
  currencyValues: new Map(),
  unpricedCurrencies: [],
  exchangeQuotes: new Map(),
};

/**
 * Currency opportunity costs + gem quotes from the last compute run.
 * Malformed/absent metadata yields empty maps (currencies then read
 * as unpriced) rather than crashing a page.
 */
export async function getComputeMetadata(
  db: Db | null,
): Promise<ComputeMetadata> {
  if (!db) return EMPTY_METADATA;
  const rows = await db
    .select({ value: appState.value })
    .from(appState)
    .where(eq(appState.key, "compute:metadata"))
    .limit(1);
  const parsed = computeMetadataSchema.safeParse(rows[0]?.value);
  if (!parsed.success) return EMPTY_METADATA;
  const currencyValues = new Map<
    string,
    { value: Rational; via: string | null }
  >();
  for (const [currencyId, entry] of Object.entries(
    parsed.data.currencyValues ?? {},
  )) {
    currencyValues.set(currencyId, {
      value: entry.copperPerUnit,
      via: entry.via ?? null,
    });
  }
  // Coin is 1c by definition even before the first compute run.
  if (!currencyValues.has("coin")) {
    currencyValues.set("coin", {
      value: rationalFromInt(1),
      via: "definition",
    });
  }
  return {
    currencyValues,
    unpricedCurrencies: parsed.data.unpricedCurrencies ?? [],
    exchangeQuotes: new Map(Object.entries(parsed.data.exchangeQuotes ?? {})),
  };
}

/** Currency value function for core EV math; null when unpriced. */
export function currencyValueFn(
  metadata: ComputeMetadata,
): (currencyId: string) => Rational | null {
  return (currencyId) => metadata.currencyValues.get(currencyId)?.value ?? null;
}

// --- Item valuation -------------------------------------------------------------

export interface ItemValue {
  id: number;
  name: string;
  icon: string | null;
  rarity: string | null;
  type: string;
  vendorValue: number;
  tradable: boolean;
  details: Record<string, unknown> | null;
  buyPrice: number | null;
  sellPrice: number | null;
  /** Net proceeds of listing undercutting by 1c; null when unlisted. */
  sellNet: Rational | null;
  /**
   * Cheapest acquisition cost per unit from the materialized solver
   * breakdown; falls back to min(direct buy, craft cost) when the
   * breakdown is missing/malformed. Null when nothing prices it.
   */
  acquisitionCost: Rational | null;
  /** Drop valuation: sell net, else vendor value, else replacement. */
  dropValue: Rational | null;
}

const breakdownUnitCostSchema = z
  .object({
    unitCost: z
      .object({
        numerator: z.string().regex(/^-?\d+$/),
        denominator: z.string().regex(/^\d+$/),
      })
      .nullable()
      .optional(),
  })
  .passthrough();

function breakdownUnitCost(raw: unknown): Rational | null {
  const parsed = breakdownUnitCostSchema.safeParse(raw);
  if (!parsed.success || !parsed.data.unitCost) return null;
  const denominator = BigInt(parsed.data.unitCost.denominator);
  if (denominator === 0n) return null;
  return rational(BigInt(parsed.data.unitCost.numerator), denominator);
}

/** Load valuation rows for a bounded set of item ids. */
export async function loadItemValues(
  db: Db,
  itemIds: readonly number[],
): Promise<Map<number, ItemValue>> {
  const ids = [...new Set(itemIds)];
  const out = new Map<number, ItemValue>();
  if (ids.length === 0) return out;
  const [itemRows, priceRows, computedRows] = await Promise.all([
    db.select().from(items).where(inArray(items.id, ids)),
    db.select().from(pricesCurrent).where(inArray(pricesCurrent.itemId, ids)),
    db.select().from(computedCosts).where(inArray(computedCosts.itemId, ids)),
  ]);
  const priceById = new Map(priceRows.map((row) => [row.itemId, row]));
  const computedById = new Map(computedRows.map((row) => [row.itemId, row]));
  for (const item of itemRows) {
    const price = priceById.get(item.id);
    const computed = computedById.get(item.id);
    const listPrice = priceToSell(
      price
        ? {
            sellPrice:
              price.sellPrice !== null ? BigInt(price.sellPrice) : null,
          }
        : undefined,
    );
    const sellNet =
      computed?.sellValue !== null && computed?.sellValue !== undefined
        ? rationalFromInt(computed.sellValue)
        : listPrice !== null
          ? rationalFromInt(Number(netProceeds(listPrice)))
          : null;
    let acquisitionCost = breakdownUnitCost(computed?.breakdown);
    if (acquisitionCost === null && computed) {
      const candidates = [computed.directBuy, computed.costToCraft].filter(
        (value): value is number => value !== null,
      );
      if (candidates.length > 0) {
        acquisitionCost = rationalFromInt(Math.min(...candidates));
      }
    }
    const dropValue =
      sellNet ??
      (item.vendorValue > 0 ? rationalFromInt(item.vendorValue) : null) ??
      acquisitionCost;
    out.set(item.id, {
      id: item.id,
      name: item.name,
      icon: item.icon,
      rarity: item.rarity,
      type: item.type,
      vendorValue: item.vendorValue,
      tradable: item.tradable,
      details: item.details,
      buyPrice: price?.buyPrice ?? null,
      sellPrice: price?.sellPrice ?? null,
      sellNet,
      acquisitionCost,
      dropValue,
    });
  }
  return out;
}

/** Exact rational copper -> integer copper DTO (half-up), null-safe. */
export function copperDto(value: Rational | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return copperToNumber(roundCopper(value));
}

/** Decimal average count from DB -> exact rational (core convention). */
export function averageRational(value: number): Rational {
  return rationalFromDecimal(String(value));
}
