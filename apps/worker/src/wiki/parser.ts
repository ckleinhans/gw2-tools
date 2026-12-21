import type { WikiAskEntry } from "./client.js";

/**
 * Parsers for GW2 Wiki SMW `action=ask` results (GFDL-licensed content;
 * see client.ts). The wiki's exact property set is not a stable API
 * contract, so parsing is deliberately tolerant: several property-name
 * aliases per field, and record printouts accepted in the shapes SMW
 * emits (arrays mixing numbers and page references, `"250 Item Name"`
 * strings, `{ fulltext }` page objects). Anything that does not parse
 * or fails sanity bounds is reported as invalid and skipped — never
 * guessed. The committed fixtures under `src/fixtures/` pin the shapes
 * these parsers are tested against; verify against the live wiki
 * before trusting a production run.
 */

export interface ParsedForgeRecipe {
  outputName: string;
  outputCount: number;
  ingredients: { name: string; count: number }[];
  sourceTitle: string;
}

export interface ParsedVendorOffer {
  itemName: string;
  vendorName: string | null;
  costAmount: number;
  costCurrencyName: string;
  quantity: number;
  sourceTitle: string;
}

export interface ParsedContainerDrop {
  containerName: string;
  dropName: string;
  averageCount: number;
  sampleSize: number | null;
  sourceTitle: string;
}

export interface ParseOutcome<T> {
  rows: T[];
  invalid: { title: string; reason: string }[];
}

/** Sanity bounds: wiki data is human-edited, treat outliers as errors. */
const MAX_COUNT = 100_000;
const MAX_OUTPUT_COUNT = 10_000;
const MAX_AVERAGE_COUNT = 10_000;

function printouts(entry: WikiAskEntry, aliases: readonly string[]): unknown[] {
  for (const alias of aliases) {
    const values = entry.printouts[alias];
    if (values !== undefined && values.length > 0) return values;
  }
  return [];
}

/** Page name from an SMW printout value, when it carries one. */
function valueName(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (Array.isArray(value)) {
    // Record printout: the name is the last non-numeric string/page ref.
    for (let i = value.length - 1; i >= 0; i--) {
      const name = valueName(value[i]);
      if (name !== null && !/^\d+(\.\d+)?$/.test(name)) return name;
    }
    return null;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.fulltext === "string") return valueName(record.fulltext);
    // SMW record printout: { "Has item currency": { item: ["Laurel"] } }
    // or { item: [...] }; the name is the last non-numeric leaf.
    const leaves = Object.values(record).flatMap((field) =>
      field !== null && typeof field === "object" && "item" in field
        ? [(field as { item: unknown }).item]
        : [field],
    );
    for (let i = leaves.length - 1; i >= 0; i--) {
      const name = valueName(leaves[i]);
      if (name !== null && !/^\d+(\.\d+)?$/.test(name)) return name;
    }
  }
  return null;
}

/** First number carried by an SMW printout value, when present. */
function valueNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replaceAll(",", ""));
    return Number.isFinite(parsed) && value.trim() !== "" ? parsed : null;
  }
  if (Array.isArray(value)) {
    for (const element of value) {
      const parsed = valueNumber(element);
      if (parsed !== null) return parsed;
    }
  }
  if (value !== null && typeof value === "object") {
    // SMW record printout: { "Has item value": { item: ["50"] }, ... }
    for (const field of Object.values(value as Record<string, unknown>)) {
      const leaf =
        field !== null && typeof field === "object" && "item" in field
          ? (field as { item: unknown }).item
          : field;
      const parsed = valueNumber(leaf);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

/** `"250 Vicious Fang"` → count + name; plain names get count 1. */
function parseCountedName(
  value: unknown,
): { name: string; count: number } | null {
  if (typeof value === "string") {
    const match = /^([\d,]+)\s+(.+)$/.exec(value.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) {
      return {
        count: Number(match[1].replaceAll(",", "")),
        name: match[2].trim(),
      };
    }
  }
  const name = valueName(value);
  if (name === null) return null;
  const count = valueNumber(value) ?? 1;
  // A bare name string parses as count 1; a record like [250, "Name"]
  // carries its count as the numeric element.
  return { name, count };
}

/** Output page title without subobject suffix: `Mystic Clover#recipe1`. */
function baseTitle(entry: WikiAskEntry): string {
  return entry.fulltext.split("#")[0]?.trim() ?? entry.fulltext;
}

function validCount(count: number, max: number): boolean {
  return Number.isInteger(count) && count > 0 && count <= max;
}

export function parseForgeRecipes(
  entries: readonly WikiAskEntry[],
): ParseOutcome<ParsedForgeRecipe> {
  const rows: ParsedForgeRecipe[] = [];
  const invalid: ParseOutcome<ParsedForgeRecipe>["invalid"] = [];
  for (const entry of entries) {
    const title = entry.fulltext;
    const outputValue = printouts(entry, [
      "Has result",
      "Has output",
      "Result",
      "Output",
    ])[0];
    let outputName = valueName(outputValue) ?? baseTitle(entry);
    let outputCount =
      valueNumber(
        printouts(entry, ["Has quantity", "Output quantity", "Quantity"])[0],
      ) ?? 1;
    // Titles like "Mystic Clover (x10)" encode the output count.
    const suffix = /^(.*?)\s*\(x(\d+)\)$/.exec(outputName);
    if (suffix?.[1] !== undefined && suffix[2] !== undefined) {
      outputName = suffix[1].trim();
      outputCount = Number(suffix[2]);
    }
    if (!validCount(outputCount, MAX_OUTPUT_COUNT)) {
      invalid.push({ title, reason: `output count ${outputCount} invalid` });
      continue;
    }

    let ingredientValues = printouts(entry, [
      "Has ingredient",
      "Ingredient",
      "Ingredients",
    ]);
    if (ingredientValues.length === 0) {
      // Slotted shape: Ingredient 1..4 as separate properties.
      ingredientValues = [1, 2, 3, 4].flatMap((slot) =>
        printouts(entry, [`Has ingredient ${slot}`, `Ingredient ${slot}`]),
      );
    }
    const ingredients: ParsedForgeRecipe["ingredients"] = [];
    let problem: string | null =
      ingredientValues.length === 0 ? "no ingredients" : null;
    for (const value of ingredientValues) {
      const parsed = parseCountedName(value);
      if (parsed === null || !validCount(parsed.count, MAX_COUNT)) {
        problem = `unparseable ingredient ${JSON.stringify(value)}`;
        break;
      }
      ingredients.push(parsed);
    }
    if (problem !== null) {
      invalid.push({ title, reason: problem });
      continue;
    }
    rows.push({ outputName, outputCount, ingredients, sourceTitle: title });
  }
  return { rows, invalid };
}

export function parseVendorOffers(
  entries: readonly WikiAskEntry[],
): ParseOutcome<ParsedVendorOffer> {
  const rows: ParsedVendorOffer[] = [];
  const invalid: ParseOutcome<ParsedVendorOffer>["invalid"] = [];
  for (const entry of entries) {
    const title = entry.fulltext;
    const itemName =
      valueName(
        printouts(entry, ["Sells item", "Has item", "Item", "Has result"])[0],
      ) ?? baseTitle(entry);
    const vendorName = valueName(
      printouts(entry, ["Has vendor", "Vendor", "Sold by"])[0],
    );
    // Live shape: "Has item cost" records ({Has item value,
    // Has item currency}); "Has coin cost" is a bare copper number.
    const itemCosts = printouts(entry, ["Has item cost"]).map((value) => {
      if (
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value)
      ) {
        const record = value as Record<string, { item?: unknown[] }>;
        const amount = valueNumber(record["Has item value"]?.item?.[0]);
        const name = valueName(record["Has item currency"]?.item?.[0]);
        return amount !== null && name !== null
          ? { name, count: amount }
          : null;
      }
      return parseCountedName(value);
    });
    const coinCost = valueNumber(printouts(entry, ["Has coin cost"])[0]);
    const costValues: unknown[] =
      itemCosts.length > 0
        ? itemCosts
        : coinCost !== null
          ? [{ name: "Coin", count: coinCost }]
          : printouts(entry, ["Has cost", "Cost"]);
    if (costValues.length === 0) {
      invalid.push({ title, reason: "no cost" });
      continue;
    }
    if (costValues.length > 1) {
      // vendor_offers models a single currency cost; a multi-currency
      // offer stored as separate rows would look cheaper than it is.
      invalid.push({ title, reason: "multi-currency cost not modeled" });
      continue;
    }
    const rawCost = costValues[0];
    const cost =
      rawCost !== null &&
      typeof rawCost === "object" &&
      "name" in rawCost &&
      "count" in rawCost
        ? (rawCost as { name: string; count: number })
        : parseCountedName(rawCost);
    if (cost === null || !validCount(cost.count, MAX_COUNT * 1_000)) {
      invalid.push({ title, reason: "unparseable cost" });
      continue;
    }
    const quantity =
      valueNumber(
        printouts(entry, ["Has item quantity", "Has quantity", "Quantity"])[0],
      ) ?? 1;
    if (!validCount(quantity, MAX_OUTPUT_COUNT)) {
      invalid.push({ title, reason: `quantity ${quantity} invalid` });
      continue;
    }
    rows.push({
      itemName,
      vendorName,
      costAmount: cost.count,
      costCurrencyName: cost.name,
      quantity,
      sourceTitle: title,
    });
  }
  return { rows, invalid };
}

export function parseContainerDrops(
  entries: readonly WikiAskEntry[],
): ParseOutcome<ParsedContainerDrop> {
  const rows: ParsedContainerDrop[] = [];
  const invalid: ParseOutcome<ParsedContainerDrop>["invalid"] = [];
  for (const entry of entries) {
    const title = entry.fulltext;
    // Live shape: subobjects on "<Container>/Drop rate" or
    // "<Container>/research" pages; drop name in the label property,
    // sometimes with a "#itemN" subobject suffix to strip.
    const containerName =
      valueName(printouts(entry, ["Has container", "Container"])[0]) ??
      baseTitle(entry).replace(/\/(Drop rate|research)$/i, "");
    const dropRaw = valueName(
      printouts(entry, [
        "Has drop rate label",
        "Has drop",
        "Drops",
        "Drop item",
        "Has item",
      ])[0],
    );
    const dropName = dropRaw?.split("#")[0]?.trim() || null;
    if (dropName === null) {
      invalid.push({ title, reason: "no drop item" });
      continue;
    }
    const averageCount = valueNumber(
      printouts(entry, [
        "Has average count",
        "Average count",
        "Has drop rate",
        "Drop rate",
      ])[0],
    );
    if (
      averageCount === null ||
      !(averageCount > 0) ||
      averageCount > MAX_AVERAGE_COUNT
    ) {
      invalid.push({
        title,
        reason: `average count ${averageCount} out of bounds`,
      });
      continue;
    }
    const sampleRaw = valueNumber(
      printouts(entry, ["Has sample size", "Sample size"])[0],
    );
    const sampleSize =
      sampleRaw !== null && Number.isInteger(sampleRaw) && sampleRaw > 0
        ? sampleRaw
        : null;
    rows.push({
      containerName,
      dropName,
      averageCount,
      sampleSize,
      sourceTitle: title,
    });
  }
  return { rows, invalid };
}
