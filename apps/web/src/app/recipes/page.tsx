import type { Metadata } from "next";
import { z } from "zod";

import { ToolEmptyState } from "@/components/empty-state";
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
  listCellClassName,
  nameCellClassName,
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
      { rows: [], total: 0, limit: PAGE_SIZE, offset, datasetEmpty: true },
    ),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <ToolHeader
        title="Recipes"
        description={
          <>
            Every crafting recipe, with what it costs to make and what you would
            make selling the result. Costs assume buy orders for ingredients;
            profit is after the 15% in trading post fees. When an item can be
            made more than one way, the{" "}
            <Badge variant="secondary">cheapest route</Badge> badge marks the
            recipe the profit number is based on. Filter by discipline or
            rating, or just search.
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
        <ToolEmptyState
          freshnessStatus={freshness.status}
          datasetEmpty={page.datasetEmpty}
          noDataTitle="No recipes yet"
          noDataMessage="No crafting recipes have loaded yet. They appear once the recipe catalog is in; costs and profit fill in after prices are recorded and crunched."
          noMatchTitle="No recipes match"
          noMatchMessage={
            params.cheapest
              ? "No cheapest-route recipes match. If costs have not been crunched yet, uncheck \u201cCheapest route only\u201d to browse every recipe; otherwise widen the discipline, rating, or profit filters."
              : "Try widening the discipline, rating, or profit filters, or clear the search."
          }
        />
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
                    <TableCell className={nameCellClassName}>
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
                    <TableCell className={listCellClassName}>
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
