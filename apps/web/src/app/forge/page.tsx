import type { Metadata } from "next";
import { z } from "zod";

import { EmptyState, WikiAttribution } from "@/components/empty-state";
import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import { PrecursorCalculator } from "@/components/precursor-calculator";
import {
  CheckboxField,
  FilterField,
  FilterForm,
  IngredientsList,
  Pagination,
  ToolHeader,
  listCellClassName,
  nameCellClassName,
  selectClassName,
} from "@/components/tool-ui";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  PAGE_SIZE,
  boolParam,
  pageParam,
  queryParam,
  singleParams,
  type RawSearchParams,
} from "@/lib/tool-params";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";
import { listForge } from "@/server/tools-ev";

export const metadata: Metadata = {
  title: "Mystic Forge",
  description:
    "Deterministic Mystic Forge recipe profit plus a precursor gamble " +
    "expected-value calculator with sourced research rates (unofficial).",
};
export const revalidate = 60;

const paramsSchema = z.object({
  q: queryParam,
  profitable: boolParam(false),
  sort: z.enum(["profit", "name", "cost"]).catch("profit"),
  page: pageParam,
});

export default async function ForgePage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = paramsSchema.parse(singleParams(await searchParams));
  const offset = (params.page - 1) * PAGE_SIZE;
  const db = getDb();
  const [page, freshness] = await Promise.all([
    safe(
      "forge",
      () =>
        listForge(db, {
          q: params.q,
          profitableOnly: params.profitable,
          sort: params.sort,
          limit: PAGE_SIZE,
          offset,
        }),
      { rows: [], total: 0, limit: PAGE_SIZE, offset },
    ),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <ToolHeader
        title="Mystic Forge"
        description={
          <>
            Mystic Forge recipes with a guaranteed output, priced per batch:
            what the ingredients cost versus what the result sells for after
            fees. The gambling side of the forge (rarity upgrades, precursor
            chasing) is not in this table. For that, use the calculator below.
            It works off player-researched rates, so treat the numbers as
            educated guesses.
          </>
        }
        freshness={freshness}
      />

      <section
        aria-labelledby="forge-recipes-heading"
        className="flex flex-col gap-4"
      >
        <h2 id="forge-recipes-heading" className="text-xl font-semibold">
          Deterministic recipes
        </h2>
        <FilterForm action="/forge" label="Forge recipe filters">
          <FilterField
            label="Search output"
            htmlFor="forge-q"
            className="min-w-48 flex-1"
          >
            <Input
              id="forge-q"
              name="q"
              type="search"
              defaultValue={params.q}
              placeholder="e.g. mystic clover, gift of…"
              maxLength={100}
            />
          </FilterField>
          <FilterField label="Sort" htmlFor="forge-sort">
            <select
              id="forge-sort"
              name="sort"
              defaultValue={params.sort}
              className={selectClassName}
            >
              <option value="profit">Profit</option>
              <option value="cost">Batch cost</option>
              <option value="name">Name</option>
            </select>
          </FilterField>
          <CheckboxField
            name="profitable"
            label="Profitable only"
            defaultChecked={params.profitable}
          />
        </FilterForm>

        {page.total === 0 ? (
          <EmptyState
            title={
              freshness.status !== "ok"
                ? "No forge recipes yet"
                : "No forge recipes match"
            }
          >
            {freshness.status === "unavailable"
              ? "Can't reach the database right now. Try again in a bit."
              : freshness.status === "empty"
                ? "Forge recipes have not loaded yet."
                : "Try a different search, or clear the profitable-only filter."}
          </EmptyState>
        ) : (
          <>
            <div className="overflow-hidden rounded-xl border">
              <Table className="min-w-[48rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Output</TableHead>
                    <TableHead>Ingredients (per batch)</TableHead>
                    <TableHead className="text-right">Batch cost</TableHead>
                    <TableHead className="text-right">Sell value</TableHead>
                    <TableHead className="text-right">Profit / batch</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.rows.map((row) => (
                    <TableRow key={row.forgeRecipeId}>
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
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          source: {row.source}
                          {row.notes ? ` · ${row.notes}` : ""}
                        </p>
                        {row.note && (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {row.note}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className={listCellClassName}>
                        <IngredientsList ingredients={row.ingredients} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Money copper={row.batchCost} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Money copper={row.batchSellValue} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Money copper={row.profit} signed />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Pagination
              basePath="/forge"
              params={{
                q: params.q || undefined,
                profitable: params.profitable ? "true" : undefined,
                sort: params.sort === "profit" ? undefined : params.sort,
              }}
              page={params.page}
              total={page.total}
              pageSize={PAGE_SIZE}
              noun="forge recipe"
            />
          </>
        )}
        <WikiAttribution />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Precursor gamble calculator</CardTitle>
          <CardDescription>
            Four same-type exotic weapons (average level 75+) for a chance at a
            precursor. Enter your own prices; rates are research estimates with
            a sensitivity range, not ArenaNet-published odds.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PrecursorCalculator />
        </CardContent>
      </Card>
    </div>
  );
}
