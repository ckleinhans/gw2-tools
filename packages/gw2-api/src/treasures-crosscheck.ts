/**
 * Pure cross-checks between gw2treasures data and the local container
 * drop / Mystic Forge recipe data (wiki-sourced in the database).
 *
 * These functions do no I/O and never mutate either side: they report
 * where the two sources agree, what gw2treasures knows that the local
 * data is missing, and what the local data has that gw2treasures does
 * not. A future scheduled job can log or surface the report; deciding
 * which side is right stays a human call.
 *
 * Important limit: gw2treasures container contents say what *can* drop
 * (`Guaranteed` / `Choice` / `Chance`), never how often. So a container
 * "agreement" means both sources list the same drop, not that they
 * agree on its rate or expected value. The one quantity comparison
 * that is meaningful is a `Guaranteed` drop: its quantity should match
 * the local average count, and a mismatch is reported separately.
 */
import type {
  TreasuresChance,
  TreasuresContainerContents,
  TreasuresForgeIngredient,
  TreasuresForgeRecipe,
} from "./treasures.js";

/**
 * One local container-drop row, shaped like the database
 * `container_drops` table: exactly one of `dropItemId` / `currencyId`
 * is set, and `averageCount` is the measured mean yield per opening.
 * `currencyId` is the local currency slug (e.g. `"karma"`), not the
 * numeric ID gw2treasures uses.
 */
export interface LocalContainerDrop {
  containerItemId: number;
  dropItemId?: number | null;
  currencyId?: string | null;
  averageCount: number;
}

/**
 * One local Mystic Forge recipe, shaped like the core `ForgeRecipe`
 * type (database `forge_recipes` + `forge_ingredients`). Ingredients
 * may be items or local currency slugs; gw2treasures recipes only
 * carry item ingredients, so a local currency ingredient can never
 * agree exactly and is reported as a difference.
 */
export interface LocalForgeRecipe {
  outputItemId: number;
  outputCount: number;
  ingredients: readonly (
    | { kind: "item"; itemId: number; count: number }
    | { kind: "currency"; currencyId: string; count: number }
  )[];
}

export interface ContainerDropAgreement {
  containerItemId: number;
  /** Set for item drops. */
  dropItemId?: number;
  /** Set for currency drops (local slug). */
  currencyId?: string;
  /** gw2treasures label; absent for currency contents. */
  chance?: TreasuresChance;
}

export interface ContainerDropDifference {
  containerItemId: number;
  dropItemId?: number;
  currencyId?: string;
  chance?: TreasuresChance;
  /** gw2treasures quantity (item) or amount range (currency). */
  quantity?: number;
  min?: number;
  max?: number;
  /** Local measured average count, when the local side has the drop. */
  averageCount?: number;
}

export interface ContainerQuantityMismatch {
  containerItemId: number;
  dropItemId: number;
  /** Quantity gw2treasures says always drops. */
  guaranteedQuantity: number;
  /** Local measured average count, which should equal it. */
  localAverageCount: number;
}

export interface ContainerCrossCheckReport {
  /** Drops both sources list for the same container. */
  agreements: ContainerDropAgreement[];
  /** Drops gw2treasures lists that local data does not have. */
  missingLocally: ContainerDropDifference[];
  /** Drops local data lists that gw2treasures does not have. */
  extraLocally: ContainerDropDifference[];
  /**
   * `Guaranteed` drops present on both sides whose quantity disagrees
   * with the local average count. `Chance`/`Choice` quantities are
   * never compared: without probabilities there is nothing to compare.
   */
  quantityMismatches: ContainerQuantityMismatch[];
  /**
   * Currency contents that could not be compared because no local slug
   * was mapped for their numeric currency ID. These are neither
   * agreements nor differences.
   */
  unmappedCurrencies: { containerItemId: number; currencyId: number }[];
  summary: {
    containersChecked: number;
    agreements: number;
    missingLocally: number;
    extraLocally: number;
    quantityMismatches: number;
    unmappedCurrencies: number;
  };
}

export interface ContainerCrossCheckOptions {
  /**
   * Numeric gw2treasures/official currency ID -> local currency slug,
   * e.g. `new Map([[2, "karma"]])`. Without a mapping, currency
   * contents are reported as unmapped and local currency drops for
   * checked containers count as extra.
   */
  currencySlugById?: ReadonlyMap<number, string>;
  /**
   * Tolerance when comparing a guaranteed quantity with the local
   * average count. Default 1e-9 (exact); measured averages from wiki
   * research may want a small epsilon.
   */
  quantityTolerance?: number;
}

/**
 * Compare gw2treasures container contents against local drop rows.
 * Only containers present in `treasures` are checked: local drops for
 * other containers are ignored, so a partial fetch never reports the
 * rest of the catalog as "extra". A container gw2treasures returns
 * with empty contents counts as checked, so its local drops are extra.
 */
export function crossCheckContainerContents(
  treasures: readonly TreasuresContainerContents[],
  localDrops: readonly LocalContainerDrop[],
  options: ContainerCrossCheckOptions = {},
): ContainerCrossCheckReport {
  const tolerance = options.quantityTolerance ?? 1e-9;
  const slugById = options.currencySlugById ?? new Map<number, string>();

  const localByContainer = new Map<number, LocalContainerDrop[]>();
  for (const drop of localDrops) {
    const rows = localByContainer.get(drop.containerItemId) ?? [];
    rows.push(drop);
    localByContainer.set(drop.containerItemId, rows);
  }

  const agreements: ContainerDropAgreement[] = [];
  const missingLocally: ContainerDropDifference[] = [];
  const extraLocally: ContainerDropDifference[] = [];
  const quantityMismatches: ContainerQuantityMismatch[] = [];
  const unmappedCurrencies: { containerItemId: number; currencyId: number }[] =
    [];

  // A container listed twice by gw2treasures is checked once, with the
  // union of its contents, so duplicates cannot double-count.
  const contentsByContainer = new Map<
    number,
    TreasuresContainerContents["contents"]
  >();
  for (const container of treasures) {
    const existing = contentsByContainer.get(container.id) ?? [];
    existing.push(...container.contents);
    contentsByContainer.set(container.id, existing);
  }

  for (const [containerItemId, contents] of contentsByContainer) {
    const localRows = localByContainer.get(containerItemId) ?? [];
    const localItems = new Map<number, LocalContainerDrop>();
    const localCurrencies = new Map<string, LocalContainerDrop>();
    for (const row of localRows) {
      if (row.dropItemId != null) {
        localItems.set(row.dropItemId, row);
      } else if (row.currencyId != null) {
        localCurrencies.set(row.currencyId, row);
      }
    }

    const seenItemIds = new Set<number>();
    const seenCurrencySlugs = new Set<string>();
    for (const content of contents) {
      if (content.type === "Item") {
        if (seenItemIds.has(content.id)) {
          continue;
        }
        seenItemIds.add(content.id);
        const local = localItems.get(content.id);
        if (!local) {
          missingLocally.push({
            containerItemId,
            dropItemId: content.id,
            chance: content.chance,
            quantity: content.quantity,
          });
          continue;
        }
        agreements.push({
          containerItemId,
          dropItemId: content.id,
          chance: content.chance,
        });
        if (
          content.chance === "Guaranteed" &&
          Math.abs(local.averageCount - content.quantity) > tolerance
        ) {
          quantityMismatches.push({
            containerItemId,
            dropItemId: content.id,
            guaranteedQuantity: content.quantity,
            localAverageCount: local.averageCount,
          });
        }
      } else {
        const slug = slugById.get(content.id);
        if (slug === undefined) {
          unmappedCurrencies.push({
            containerItemId,
            currencyId: content.id,
          });
          continue;
        }
        if (seenCurrencySlugs.has(slug)) {
          continue;
        }
        seenCurrencySlugs.add(slug);
        if (localCurrencies.has(slug)) {
          agreements.push({ containerItemId, currencyId: slug });
        } else {
          missingLocally.push({
            containerItemId,
            currencyId: slug,
            min: content.min,
            max: content.max,
          });
        }
      }
    }

    for (const [dropItemId, row] of localItems) {
      if (!seenItemIds.has(dropItemId)) {
        extraLocally.push({
          containerItemId,
          dropItemId,
          averageCount: row.averageCount,
        });
      }
    }
    for (const [currencyId, row] of localCurrencies) {
      if (!seenCurrencySlugs.has(currencyId)) {
        extraLocally.push({
          containerItemId,
          currencyId,
          averageCount: row.averageCount,
        });
      }
    }
  }

  const byContainerThenDrop = (
    a: { containerItemId: number; dropItemId?: number; currencyId?: string },
    b: { containerItemId: number; dropItemId?: number; currencyId?: string },
  ): number =>
    a.containerItemId - b.containerItemId ||
    (a.dropItemId ?? Number.MAX_SAFE_INTEGER) -
      (b.dropItemId ?? Number.MAX_SAFE_INTEGER) ||
    String(a.currencyId ?? "").localeCompare(String(b.currencyId ?? ""));
  agreements.sort(byContainerThenDrop);
  missingLocally.sort(byContainerThenDrop);
  extraLocally.sort(byContainerThenDrop);
  quantityMismatches.sort(
    (a, b) =>
      a.containerItemId - b.containerItemId || a.dropItemId - b.dropItemId,
  );
  unmappedCurrencies.sort(
    (a, b) =>
      a.containerItemId - b.containerItemId || a.currencyId - b.currencyId,
  );

  return {
    agreements,
    missingLocally,
    extraLocally,
    quantityMismatches,
    unmappedCurrencies,
    summary: {
      containersChecked: contentsByContainer.size,
      agreements: agreements.length,
      missingLocally: missingLocally.length,
      extraLocally: extraLocally.length,
      quantityMismatches: quantityMismatches.length,
      unmappedCurrencies: unmappedCurrencies.length,
    },
  };
}

export interface ForgeRecipeAgreement {
  outputItemId: number;
  ingredients: TreasuresForgeIngredient[];
}

export interface ForgeRecipeDifference {
  outputItemId: number;
  /** Item ingredients; local currency ingredients use `currencyId`. */
  ingredients: (
    | { itemId: number; quantity: number }
    | { currencyId: string; quantity: number }
  )[];
  outputCount?: number;
}

export interface ForgeCrossCheckReport {
  /** Recipes both sources list identically (ingredients and yield). */
  agreements: ForgeRecipeAgreement[];
  /** Recipes gw2treasures lists that local data does not have. */
  missingLocally: ForgeRecipeDifference[];
  /** Recipes local data lists that gw2treasures does not have. */
  extraLocally: ForgeRecipeDifference[];
  summary: {
    outputsChecked: number;
    agreements: number;
    missingLocally: number;
    extraLocally: number;
  };
}

export interface ForgeCrossCheckOptions {
  /**
   * Output item IDs that were looked up, including ones gw2treasures
   * returned no recipe for. Local recipes for these outputs count as
   * extra when unmatched; local recipes for unchecked outputs are
   * ignored. Defaults to the outputs present in `treasures`.
   */
  checkedOutputItemIds?: readonly number[];
}

/**
 * Compare gw2treasures Mystic Forge recipes against local recipes.
 * Two recipes agree when they produce the same item with the same
 * ingredient multiset (order does not matter; repeated ingredients
 * sum) and, where gw2treasures states a fixed output quantity, the
 * same yield. A stated yield range agrees when the local output count
 * falls inside it. Matching is one-to-one: duplicate recipes on one
 * side need duplicates on the other to agree.
 */
export function crossCheckForgeRecipes(
  treasures: readonly TreasuresForgeRecipe[],
  localRecipes: readonly LocalForgeRecipe[],
  options: ForgeCrossCheckOptions = {},
): ForgeCrossCheckReport {
  const checkedOutputs = new Set(
    options.checkedOutputItemIds ??
      treasures.map((recipe) => recipe.outputItemId),
  );

  const localByOutput = new Map<number, LocalForgeRecipe[]>();
  for (const recipe of localRecipes) {
    if (!checkedOutputs.has(recipe.outputItemId)) {
      continue;
    }
    const rows = localByOutput.get(recipe.outputItemId) ?? [];
    rows.push(recipe);
    localByOutput.set(recipe.outputItemId, rows);
  }

  const agreements: ForgeRecipeAgreement[] = [];
  const missingLocally: ForgeRecipeDifference[] = [];
  const matchedLocal = new Set<LocalForgeRecipe>();

  for (const recipe of treasures) {
    const candidates = localByOutput.get(recipe.outputItemId) ?? [];
    const match = candidates.find(
      (local) => !matchedLocal.has(local) && forgeRecipesAgree(recipe, local),
    );
    if (match) {
      matchedLocal.add(match);
      agreements.push({
        outputItemId: recipe.outputItemId,
        ingredients: sortedIngredients(recipe.ingredients),
      });
    } else {
      missingLocally.push({
        outputItemId: recipe.outputItemId,
        ingredients: sortedIngredients(recipe.ingredients),
        ...(recipe.outputQuantity !== undefined
          ? { outputCount: recipe.outputQuantity }
          : {}),
      });
    }
  }

  const extraLocally: ForgeRecipeDifference[] = [];
  for (const recipes of localByOutput.values()) {
    for (const recipe of recipes) {
      if (matchedLocal.has(recipe)) {
        continue;
      }
      extraLocally.push({
        outputItemId: recipe.outputItemId,
        ingredients: recipe.ingredients
          .map((ingredient) =>
            ingredient.kind === "item"
              ? { itemId: ingredient.itemId, quantity: ingredient.count }
              : {
                  currencyId: ingredient.currencyId,
                  quantity: ingredient.count,
                },
          )
          .sort(compareDifferenceIngredients),
        outputCount: recipe.outputCount,
      });
    }
  }

  const byOutput = (
    a: { outputItemId: number },
    b: { outputItemId: number },
  ): number => a.outputItemId - b.outputItemId;
  agreements.sort(byOutput);
  missingLocally.sort(byOutput);
  extraLocally.sort(byOutput);

  return {
    agreements,
    missingLocally,
    extraLocally,
    summary: {
      outputsChecked: checkedOutputs.size,
      agreements: agreements.length,
      missingLocally: missingLocally.length,
      extraLocally: extraLocally.length,
    },
  };
}

function forgeRecipesAgree(
  treasures: TreasuresForgeRecipe,
  local: LocalForgeRecipe,
): boolean {
  if (
    treasures.outputQuantity !== undefined &&
    treasures.outputQuantity !== local.outputCount
  ) {
    return false;
  }
  if (
    treasures.outputMin !== undefined &&
    local.outputCount < treasures.outputMin
  ) {
    return false;
  }
  if (
    treasures.outputMax !== undefined &&
    local.outputCount > treasures.outputMax
  ) {
    return false;
  }
  const wanted = new Map<number, number>();
  for (const ingredient of treasures.ingredients) {
    wanted.set(
      ingredient.itemId,
      (wanted.get(ingredient.itemId) ?? 0) + ingredient.quantity,
    );
  }
  for (const ingredient of local.ingredients) {
    if (ingredient.kind !== "item") {
      // gw2treasures recipes carry item ingredients only, so a local
      // currency ingredient can never match exactly.
      return false;
    }
    const remaining = wanted.get(ingredient.itemId);
    if (remaining === undefined) {
      return false;
    }
    if (remaining === ingredient.count) {
      wanted.delete(ingredient.itemId);
    } else if (remaining > ingredient.count) {
      wanted.set(ingredient.itemId, remaining - ingredient.count);
    } else {
      return false;
    }
  }
  return wanted.size === 0;
}

function sortedIngredients(
  ingredients: readonly TreasuresForgeIngredient[],
): TreasuresForgeIngredient[] {
  const totals = new Map<number, number>();
  for (const ingredient of ingredients) {
    totals.set(
      ingredient.itemId,
      (totals.get(ingredient.itemId) ?? 0) + ingredient.quantity,
    );
  }
  return [...totals.entries()]
    .map(([itemId, quantity]) => ({ itemId, quantity }))
    .sort((a, b) => a.itemId - b.itemId);
}

function compareDifferenceIngredients(
  a: ForgeRecipeDifference["ingredients"][number],
  b: ForgeRecipeDifference["ingredients"][number],
): number {
  const aKey = "itemId" in a ? a.itemId : Number.MAX_SAFE_INTEGER;
  const bKey = "itemId" in b ? b.itemId : Number.MAX_SAFE_INTEGER;
  if (aKey !== bKey) {
    return aKey - bKey;
  }
  const aCurrency = "currencyId" in a ? a.currencyId : "";
  const bCurrency = "currencyId" in b ? b.currencyId : "";
  return aCurrency.localeCompare(bCurrency);
}
