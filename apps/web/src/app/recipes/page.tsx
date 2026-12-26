import type { Metadata } from "next";
import { z } from "zod";

import { ToolEmptyState } from "@/components/empty-state";
import {
  CheckboxField,
  FilterForm,
  NumberField,
  SelectField,
  TextField,
} from "@/components/filter-form";
import { ItemLink } from "@/components/item-link";
import { Money, ProfitMoney } from "@/components/money";
import {
  IngredientsList,
  PercentCell,
  ToolHeader,
  listCellClassName,
  stickyFirstHeadClassName,
  stickyNameCellClassName,
} from "@/components/tool-ui";
import { Badge } from "@/components/ui/badge";
import {
  DataTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount } from "@/lib/format";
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
  minSupply: optionalIntParam(0, 1_000_000_000),
  minDemand: optionalIntParam(0, 1_000_000_000),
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
          // Output-item liquidity floors, both default 10: a
          // supply-of-1 listing at 10,000g otherwise tops profit.
          minSupply: params.minSupply ?? 10,
          minDemand: params.minDemand ?? 10,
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
            Recipe cost and sale profit after 15% fees, assuming buy-order
            ingredients. The <Badge variant="secondary">cheapest route</Badge>{" "}
            badge marks the recipe profit is based on.
          </>
        }
        freshness={freshness}
      />

      <FilterForm action="/recipes" label="Recipe filters">
        <TextField
          label="Search output item"
          id="recipe-q"
          className="min-w-48 flex-1"
          type="search"
          name="q"
          defaultValue={params.q}
          placeholder="e.g. iron ingot, berserker…"
          maxLength={100}
        />
        <SelectField
          label="Discipline"
          id="recipe-discipline"
          name="discipline"
          defaultValue={params.discipline}
          options={[
            { value: "", label: "All disciplines" },
            ...DISCIPLINES.map((discipline) => ({
              value: discipline,
              label: discipline,
            })),
          ]}
        />
        <NumberField
          label="Min rating"
          id="recipe-min"
          name="minRating"
          defaultValue={params.minRating ?? ""}
          min={0}
          max={500}
          inputClassName="w-24"
        />
        <NumberField
          label="Max rating"
          id="recipe-max"
          name="maxRating"
          defaultValue={params.maxRating ?? ""}
          min={0}
          max={500}
          inputClassName="w-24"
        />
        <NumberField
          label="Min supply"
          id="recipe-min-supply"
          name="minSupply"
          defaultValue={params.minSupply ?? 10}
          min={0}
          inputClassName="w-28"
        />
        <NumberField
          label="Min demand"
          id="recipe-min-demand"
          name="minDemand"
          defaultValue={params.minDemand ?? 10}
          min={0}
          inputClassName="w-28"
        />
        <SelectField
          label="Sort"
          id="recipe-sort"
          name="sort"
          defaultValue={params.sort}
          options={[
            { value: "profit", label: "Profit" },
            { value: "roi", label: "ROI" },
            { value: "cost", label: "Craft cost" },
            { value: "rating", label: "Rating" },
            { value: "name", label: "Name" },
          ]}
        />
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
          <DataTable
            className="min-w-[64rem]"
            pagination={{
              mode: "server",
              basePath: "/recipes",
              params: {
                q: params.q || undefined,
                discipline: params.discipline || undefined,
                minRating: params.minRating?.toString(),
                maxRating: params.maxRating?.toString(),
                profitable: params.profitable ? "true" : undefined,
                cheapest: params.cheapest ? undefined : "false",
                minSupply:
                  params.minSupply === undefined || params.minSupply === 10
                    ? undefined
                    : params.minSupply.toString(),
                minDemand:
                  params.minDemand === undefined || params.minDemand === 10
                    ? undefined
                    : params.minDemand.toString(),
                sort: params.sort === "profit" ? undefined : params.sort,
              },
              page: params.page,
              total: page.total,
              pageSize: PAGE_SIZE,
              noun: "recipe",
            }}
          >
            <TableHeader>
              <TableRow>
                <TableHead className={stickyFirstHeadClassName}>
                  Output
                </TableHead>
                <TableHead>Discipline · rating</TableHead>
                <TableHead>Ingredients</TableHead>
                <TableHead className="text-right">Craft cost</TableHead>
                <TableHead className="text-right">Sell value</TableHead>
                <TableHead className="text-right">Profit</TableHead>
                <TableHead className="text-right">ROI</TableHead>
                <TableHead className="text-right">Supply</TableHead>
                <TableHead className="text-right">Demand</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.rows.map((row) => (
                <TableRow key={row.recipeId}>
                  <TableCell className={stickyNameCellClassName}>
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
                    <ProfitMoney copper={row.profit} />
                  </TableCell>
                  <TableCell className="text-right">
                    <PercentCell value={row.roi} fraction />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(row.supply)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(row.demand)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </DataTable>
        </>
      )}
    </div>
  );
}
