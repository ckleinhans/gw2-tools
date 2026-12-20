import type { Metadata } from "next";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  CheckboxField,
  FilterField,
  FilterForm,
  IngredientsList,
  Pagination,
  PercentCell,
  ToolHeader,
  selectClassName,
} from "@/components/tool-ui";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DISCIPLINES } from "@/lib/tool-types";
import {
  PAGE_SIZE,
  boolParam,
  optionalIntParam,
  pageParam,
  queryParam,
  singleParams,
  type RawSearchParams,
} from "@/lib/tool-params";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";
import { listRecipes } from "@/server/tools-market";

export const metadata: Metadata = {
  title: "Recipes",
  description:
    "Browse and search Guild Wars 2 crafting recipes by discipline and " +
    "rating, with cheapest-route craft cost and profit (unofficial).",
};
export const revalidate = 60;

const paramsSchema = z.object({
  q: queryParam,
  discipline: z.enum(["", ...DISCIPLINES]).catch(""),
  minRating: optionalIntParam(0, 500),
  maxRating: optionalIntParam(0, 500),
  profitable: boolParam(false),
  cheapest: boolParam(true),
  sort: z.enum(["profit", "roi", "rating", "name", "cost"]).catch("profit"),
  page: pageParam,
});

export default async function RecipesPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = paramsSchema.parse(singleParams(await searchParams));
  const offset = (params.page - 1) * PAGE_SIZE;
  const db = getDb();
  const [page, freshness] = await Promise.all([
    safe(
      "recipes",
      () =>
        listRecipes(db, {
          q: params.q,
          ...(params.discipline ? { discipline: params.discipline } : {}),
          ...(params.minRating !== undefined
            ? { minRating: params.minRating }
            : {}),
          ...(params.maxRating !== undefined
            ? { maxRating: params.maxRating }
            : {}),
          profitableOnly: params.profitable,
          cheapestOnly: params.cheapest,
          sort: params.sort,
          limit: PAGE_SIZE,
          offset,
        }),
      { rows: [], total: 0, limit: PAGE_SIZE, offset },
    ),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <ToolHeader
        title="Recipes"
        description={
          <>
            Crafting recipes with cheapest-route cost and profit per output
            unit. Profit assumes buy-order ingredient prices and selling the
            output undercutting the lowest listing, after the 5% + 10%
            trading-post fees. Recipes marked{" "}
            <Badge variant="secondary">cheapest route</Badge> are the route the
            profit figure belongs to.
          </>
        }
        freshness={freshness}
      />

      <FilterForm action="/recipes" label="Recipe filters">
        <FilterField
          label="Search output item"
          htmlFor="recipe-q"
          className="min-w-48 flex-1"
        >
          <Input
            id="recipe-q"
            name="q"
            type="search"
            defaultValue={params.q}
            placeholder="e.g. iron ingot, berserker…"
            maxLength={100}
          />
        </FilterField>
        <FilterField label="Discipline" htmlFor="recipe-discipline">
          <select
            id="recipe-discipline"
            name="discipline"
            defaultValue={params.discipline}
            className={selectClassName}
          >
            <option value="">All disciplines</option>
            {DISCIPLINES.map((discipline) => (
              <option key={discipline} value={discipline}>
                {discipline}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Min rating" htmlFor="recipe-min">
          <Input
            id="recipe-min"
            name="minRating"
            type="number"
            min={0}
            max={500}
            defaultValue={params.minRating ?? ""}
            className="w-24"
          />
        </FilterField>
        <FilterField label="Max rating" htmlFor="recipe-max">
          <Input
            id="recipe-max"
            name="maxRating"
            type="number"
            min={0}
            max={500}
            defaultValue={params.maxRating ?? ""}
            className="w-24"
          />
        </FilterField>
        <FilterField label="Sort" htmlFor="recipe-sort">
          <select
            id="recipe-sort"
            name="sort"
            defaultValue={params.sort}
            className={selectClassName}
          >
            <option value="profit">Profit</option>
            <option value="roi">ROI</option>
            <option value="cost">Craft cost</option>
            <option value="rating">Rating</option>
            <option value="name">Name</option>
          </select>
        </FilterField>
        <CheckboxField
          name="profitable"
          label="Profitable only"
          defaultChecked={params.profitable}
        />
        <CheckboxField
          name="cheapest"
          label="Cheapest route only"
          defaultChecked={params.cheapest}
        />
      </FilterForm>

      {page.total === 0 ? (
        <EmptyState
          title={
            freshness.status !== "ok" ? "No recipes yet" : "No recipes match"
          }
        >
          {freshness.status === "unavailable"
            ? "The database is not reachable right now."
            : freshness.status === "empty"
              ? "Recipes appear here after the first ingestion cycle."
              : freshness.provisional && params.cheapest
                ? "Price data is still provisional (see the banner above), so no recipe has a computed cheapest route yet — a recipe only counts once all its ingredients are priced. Uncheck “Cheapest route only” to browse every recipe meanwhile; this fills in after the first full price cycle and recompute."
                : freshness.provisional
                  ? "Price data is still provisional (see the banner above), so computed costs and profits may be missing. Try widening the discipline, rating, or profit filters."
                  : "Try widening the discipline, rating, or profit filters."}
        </EmptyState>
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border">
            <Table className="min-w-[64rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>Output</TableHead>
                  <TableHead>Discipline · rating</TableHead>
                  <TableHead>Ingredients</TableHead>
                  <TableHead className="text-right">Craft cost</TableHead>
                  <TableHead className="text-right">Sell value</TableHead>
                  <TableHead className="text-right">Profit</TableHead>
                  <TableHead className="text-right">ROI</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.rows.map((row) => (
                  <TableRow key={row.recipeId}>
                    <TableCell className="max-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <ItemLink
                          id={row.outputItemId}
                          name={row.outputName}
                          icon={row.outputIcon}
                          rarity={row.outputRarity}
                        />
                        {row.outputCount > 1 && (
                          <span className="text-muted-foreground">
                            ×{row.outputCount}
                          </span>
                        )}
                        {row.isCheapestRoute && (
                          <Badge variant="secondary">cheapest route</Badge>
                        )}
                        {row.flags.includes("AutoLearned") === false &&
                          row.flags.length > 0 && (
                            <Badge variant="outline">
                              {row.flags.join(", ")}
                            </Badge>
                          )}
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {row.type} · recipe #{row.recipeId}
                      </p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {row.disciplines.length > 0
                        ? row.disciplines.join(", ")
                        : "—"}
                      <span className="text-muted-foreground">
                        {" "}
                        · {row.minRating}
                      </span>
                    </TableCell>
                    <TableCell>
                      <IngredientsList ingredients={row.ingredients} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.costToCraft} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.sellValue} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.profit} signed />
                    </TableCell>
                    <TableCell className="text-right">
                      <PercentCell value={row.roi} fraction />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            basePath="/recipes"
            params={{
              q: params.q || undefined,
              discipline: params.discipline || undefined,
              minRating: params.minRating?.toString(),
              maxRating: params.maxRating?.toString(),
              profitable: params.profitable ? "true" : undefined,
              cheapest: params.cheapest ? undefined : "false",
              sort: params.sort === "profit" ? undefined : params.sort,
            }}
            page={params.page}
            total={page.total}
            pageSize={PAGE_SIZE}
            noun="recipe"
          />
        </>
      )}
    </div>
  );
}
