/**
 * Daily crafting, pure helpers.
 *
 * A handful of Guild Wars 2 recipes can only be made once per day,
 * per account. The official API lists them as string ids
 * (`/v2/dailycrafting`, e.g. "lump_of_mithrillium") and, for a
 * connected account, which ones are already done today
 * (`/v2/account/dailycrafting`). The ids are not item ids, so the
 * known ones are mapped to their in-game item names here; the server
 * layer then looks those names up in the local catalog for prices,
 * recipes, and computed craft costs. An id the API adds later still
 * shows up, just without the extra detail until it is added below.
 */

export interface KnownDailyCrafting {
  /** Id as returned by the GW2 API. */
  id: string;
  /** Display name (also the catalog item name to look up). */
  itemName: string;
  /** Tradable material this feeds into, when there is one main use. */
  usedForName: string | null;
  /** One plain-language line about what it is for. */
  note: string;
}

export const KNOWN_DAILY_CRAFTING: readonly KnownDailyCrafting[] = [
  {
    id: "charged_quartz_crystal",
    itemName: "Charged Quartz Crystal",
    usedForName: null,
    note: "Quartz crystals charged at a place of power. Turns up in ascended gear, collections, and a long list of recipes.",
  },
  {
    id: "lump_of_mithrillium",
    itemName: "Lump of Mithrillium",
    usedForName: "Deldrimor Steel Ingot",
    note: "The daily step on the way to a Deldrimor Steel Ingot, the ascended metal.",
  },
  {
    id: "glob_of_elder_spirit_residue",
    itemName: "Glob of Elder Spirit Residue",
    usedForName: "Spiritwood Plank",
    note: "The daily step on the way to a Spiritwood Plank, the ascended wood.",
  },
  {
    id: "spool_of_silk_weaving_thread",
    itemName: "Spool of Silk Weaving Thread",
    usedForName: "Bolt of Damask",
    note: "The daily step on the way to a Bolt of Damask, the ascended cloth.",
  },
  {
    id: "spool_of_thick_elonian_cord",
    itemName: "Spool of Thick Elonian Cord",
    usedForName: "Elonian Leather Square",
    note: "The daily step on the way to an Elonian Leather Square, the ascended leather.",
  },
];

const KNOWN_BY_ID = new Map(
  KNOWN_DAILY_CRAFTING.map((entry) => [entry.id, entry]),
);

/** Ids to show when the GW2 API cannot be reached. */
export const FALLBACK_DAILY_CRAFTING_IDS: readonly string[] =
  KNOWN_DAILY_CRAFTING.map((entry) => entry.id);

export function knownDailyCrafting(id: string): KnownDailyCrafting | null {
  return KNOWN_BY_ID.get(id) ?? null;
}

const SMALL_WORDS = new Set(["of", "the", "a", "an", "and"]);

/** "lump_of_mithrillium" -> "Lump of Mithrillium". */
export function dailyCraftingLabel(id: string): string {
  const known = knownDailyCrafting(id);
  if (known) return known.itemName;
  return id
    .split("_")
    .filter((word) => word.length > 0)
    .map((word, index) =>
      index > 0 && SMALL_WORDS.has(word)
        ? word
        : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(" ");
}

/**
 * Catalog item name to look up for an API id. For an unknown id the
 * label is the best guess; if nothing in the catalog matches, the
 * row simply renders without prices or a recipe.
 */
export function dailyCraftingItemName(id: string): string {
  return knownDailyCrafting(id)?.itemName ?? dailyCraftingLabel(id);
}

export interface DailyCraftingEntry {
  id: string;
  label: string;
  /** True/false when account data is known, null when it is not. */
  done: boolean | null;
}

/**
 * Merge the public id list with the account's done list. Duplicates
 * are dropped, known ids keep the order above (charged quartz first,
 * then the four ascended refinements), and anything new from the API
 * follows in the order it arrived. A null done list means "we do not
 * know" (no account connected, or the lookup failed), which is
 * different from "nothing done yet".
 */
export function mergeDailyCraftingIds(
  ids: readonly string[],
  doneIds: readonly string[] | null,
): DailyCraftingEntry[] {
  const done = doneIds === null ? null : new Set(doneIds);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  const knownOrder = new Map(
    KNOWN_DAILY_CRAFTING.map((entry, index) => [entry.id, index]),
  );
  unique.sort((a, b) => {
    const rankA = knownOrder.get(a);
    const rankB = knownOrder.get(b);
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
    if (rankA !== undefined) return -1;
    if (rankB !== undefined) return 1;
    return 0; // stable sort keeps API order for unknown ids
  });
  return unique.map((id) => ({
    id,
    label: dailyCraftingLabel(id),
    done: done === null ? null : done.has(id),
  }));
}

/**
 * The next daily reset: midnight UTC, strictly after `now`. Daily
 * crafting cooldowns reset then for everyone at once; it is not
 * 24 hours after you last crafted, and it does not follow your
 * local timezone. At exactly midnight the reset has just happened,
 * so the next one is a day away.
 */
export function nextDailyResetUtc(now: Date): Date {
  const reset = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  if (reset.getTime() <= now.getTime()) {
    reset.setUTCDate(reset.getUTCDate() + 1);
  }
  return reset;
}

export function msUntilDailyReset(now: Date): number {
  return Math.max(0, nextDailyResetUtc(now).getTime() - now.getTime());
}

/** "5h 12m 09s", "12m 05s", "42s". Negative or zero reads as "now". */
export function formatResetCountdown(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "now";
  const totalSeconds = Math.ceil(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  if (hours > 0) return `${hours}h ${pad(minutes)}m ${pad(seconds)}s`;
  if (minutes > 0) return `${minutes}m ${pad(seconds)}s`;
  return `${seconds}s`;
}

export type CraftVsBuyKind =
  "craft" | "buy" | "even" | "account-bound" | "unknown";

export interface CraftVsBuy {
  kind: CraftVsBuyKind;
  /** Copper saved by the cheaper side, when both sides are priced. */
  savingCopper: number | null;
  message: string;
}

/**
 * Craft it or buy it? Compares the computed cost of crafting (the
 * ingredients, valued the same way as everywhere else on the site)
 * with buying the finished item. Within 2% counts as even, since
 * prices move around more than that while you read the page. Most
 * daily-crafting items are account-bound, so there is no buying
 * them at all; that is said plainly instead of inventing a price.
 */
export function craftVsBuy(input: {
  costToCraft: number | null;
  directBuy: number | null;
  tradable: boolean | null;
}): CraftVsBuy {
  const { costToCraft, directBuy, tradable } = input;
  if (directBuy === null && tradable === false) {
    return {
      kind: "account-bound",
      savingCopper: null,
      message:
        costToCraft === null
          ? "Account-bound, so you cannot buy it instead. Crafting it yourself is the only way."
          : "Account-bound, so you cannot buy it instead. The craft cost is what the ingredients run you.",
    };
  }
  if (costToCraft === null || directBuy === null) {
    return {
      kind: "unknown",
      savingCopper: null,
      message: "Not enough price data yet to call this one.",
    };
  }
  const saving = Math.abs(directBuy - costToCraft);
  const dearer = Math.max(directBuy, costToCraft);
  if (dearer === 0 || saving / dearer <= 0.02) {
    return {
      kind: "even",
      savingCopper: saving,
      message:
        "About the same either way. Craft it if you have the day to spare.",
    };
  }
  if (costToCraft < directBuy) {
    return {
      kind: "craft",
      savingCopper: saving,
      message: "Crafting comes out cheaper than buying it finished.",
    };
  }
  return {
    kind: "buy",
    savingCopper: saving,
    message: "Buying it finished is cheaper than the ingredients right now.",
  };
}

export interface DailyCraftingEconomics {
  /** The daily item itself cannot be bought or sold. */
  accountBound: boolean;
  /**
   * What skipping the craft would cost to buy instead. Null for
   * account-bound items — there is no purchase to price, so the page
   * shows a dash rather than inventing an opportunity cost.
   */
  opportunityCostCopper: number | null;
  /**
   * Sell value of what the craft feeds into (or the item itself when
   * tradable). Shown even when account-bound: the downstream material
   * still sells, so the payoff is real even though the input is not
   * purchasable.
   */
  profitCopper: number | null;
}

export function dailyCraftingEconomics(input: {
  tradable: boolean | null;
  directBuy: number | null;
  sellValue: number | null;
}): DailyCraftingEconomics {
  const accountBound = input.tradable === false;
  return {
    accountBound,
    opportunityCostCopper: accountBound ? null : input.directBuy,
    profitCopper: input.sellValue,
  };
}
