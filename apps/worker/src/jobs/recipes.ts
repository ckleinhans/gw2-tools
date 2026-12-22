import { currencies, items, recipeIngredients, recipes } from "@gw2-tools/db";
import type { Gw2Recipe } from "@gw2-tools/gw2-api";
import { inArray, sql } from "drizzle-orm";

import { chunk, sample, type JobFn } from "../context.js";
import { pipelined, ProgressReporter, UPSERT_BATCH } from "./pipeline.js";

/** IDs per API bulk call; see items.ts for the sizing rationale. */
const FETCH_BATCH = 2_000;

/**
 * GW2 API currency ids (`/v2/currencies`) mapped to seeded currency
 * slugs. Only ids verified against the API are listed; a recipe using
 * any other currency is skipped and reported rather than guessed.
 * (1 Coin, 2 Karma, 3 Laurel, 4 Gem, 23 Spirit Shard.)
 */
export const CURRENCY_ID_TO_SLUG: Readonly<Record<number, string>> = {
  1: "coin",
  2: "karma",
  3: "laurel",
  4: "gem",
  23: "spirit-shard",
};

interface PreparedRecipe {
  recipe: Gw2Recipe;
  ingredients: {
    position: number;
    itemId: number | null;
    currencyId: string | null;
    count: number;
  }[];
}

/**
 * Mirror `/v2/recipes` + ingredients.
 *
 * Always a full sweep (recipes are few enough that re-fetching is cheap,
 * and ingredient lists do change between builds). A recipe is skipped
 * and reported when its output item, any item ingredient, or a currency
 * ingredient cannot be resolved locally — storing a partial ingredient
 * list would silently corrupt cost math downstream. Ingredients are
 * delete-and-reinserted per recipe inside the batch transaction, so
 * re-runs are idempotent and never leave stale ingredient rows.
 */
export const syncRecipes: JobFn = async (ctx) => {
  const [allIds, itemRows, currencyRows] = await Promise.all([
    ctx.api.recipeIds(),
    ctx.db.select({ id: items.id }).from(items),
    ctx.db.select({ id: currencies.id }).from(currencies),
  ]);
  const knownItems = new Set(itemRows.map((row) => row.id));
  const knownCurrencies = new Set(currencyRows.map((row) => row.id));

  let upserted = 0;
  const skipped: { recipeId: number; reason: string }[] = [];
  const missingIds: number[] = [];

  const progress = new ProgressReporter(ctx, "sync-recipes", allIds.length);
  progress.start({ knownItems: knownItems.size });
  await pipelined(
    chunk(allIds, FETCH_BATCH),
    (batch) => ctx.api.recipes(batch),
    async ({ items: fetched, missingIds: missing }, batch) => {
      missingIds.push(...missing);

      const prepared: PreparedRecipe[] = [];
      for (const recipe of fetched) {
        const problem = prepare(recipe, knownItems, knownCurrencies);
        if (typeof problem === "string") {
          skipped.push({ recipeId: recipe.id, reason: problem });
        } else {
          prepared.push(problem);
        }
      }
      if (prepared.length > 0) {
        const now = ctx.now();
        await ctx.db.transaction(async (tx) => {
          for (const rows of chunk(prepared, UPSERT_BATCH)) {
            await tx
              .insert(recipes)
              .values(
                rows.map(({ recipe }) => ({
                  id: recipe.id,
                  type: recipe.type,
                  outputItemId: recipe.output_item_id,
                  outputCount: recipe.output_item_count ?? 1,
                  minRating: recipe.min_rating ?? 0,
                  disciplines: recipe.disciplines ?? [],
                  flags: recipe.flags ?? [],
                  chatLink: recipe.chat_link ?? null,
                  updatedAt: now,
                })),
              )
              .onConflictDoUpdate({
                target: recipes.id,
                set: {
                  type: sql`excluded.type`,
                  outputItemId: sql`excluded.output_item_id`,
                  outputCount: sql`excluded.output_count`,
                  minRating: sql`excluded.min_rating`,
                  disciplines: sql`excluded.disciplines`,
                  flags: sql`excluded.flags`,
                  chatLink: sql`excluded.chat_link`,
                  updatedAt: sql`excluded.updated_at`,
                },
              });
          }
          // Replace ingredients wholesale for exactly these recipes.
          await tx.delete(recipeIngredients).where(
            inArray(
              recipeIngredients.recipeId,
              prepared.map(({ recipe }) => recipe.id),
            ),
          );
          const ingredientRows = prepared.flatMap(({ recipe, ingredients }) =>
            ingredients.map((ingredient) => ({
              recipeId: recipe.id,
              ...ingredient,
            })),
          );
          for (const rows of chunk(ingredientRows, UPSERT_BATCH)) {
            if (rows.length > 0) {
              await tx.insert(recipeIngredients).values(rows);
            }
          }
        });
        upserted += prepared.length;
      }
      progress.advance(batch.length);
    },
  );

  return {
    rowsProcessed: upserted,
    details: {
      totalIds: allIds.length,
      skippedCount: skipped.length,
      skipped: sample(skipped),
      missingIds: sample(missingIds),
      missingCount: missingIds.length,
    },
  };
};

/** Resolve one recipe's references, or explain why it must be skipped. */
function prepare(
  recipe: Gw2Recipe,
  knownItems: ReadonlySet<number>,
  knownCurrencies: ReadonlySet<string>,
): PreparedRecipe | string {
  if (!knownItems.has(recipe.output_item_id)) {
    return `output item ${recipe.output_item_id} not in items`;
  }
  const ingredients: PreparedRecipe["ingredients"] = [];
  for (const [position, ingredient] of (recipe.ingredients ?? []).entries()) {
    if (!Number.isInteger(ingredient.count) || ingredient.count <= 0) {
      return `ingredient count ${ingredient.count} is not positive`;
    }
    if (ingredient.type === "Item") {
      if (!knownItems.has(ingredient.id)) {
        return `ingredient item ${ingredient.id} not in items`;
      }
      ingredients.push({
        position,
        itemId: ingredient.id,
        currencyId: null,
        count: ingredient.count,
      });
    } else if (ingredient.type === "Currency") {
      const slug = CURRENCY_ID_TO_SLUG[ingredient.id];
      if (slug === undefined) {
        return `currency id ${ingredient.id} has no known slug mapping`;
      }
      if (!knownCurrencies.has(slug)) {
        return `currency ${slug} is not seeded`;
      }
      ingredients.push({
        position,
        itemId: null,
        currencyId: slug,
        count: ingredient.count,
      });
    } else {
      // e.g. GuildUpgrade ingredients have no local representation.
      return `unsupported ingredient type ${ingredient.type}`;
    }
  }
  return { recipe, ingredients };
}
