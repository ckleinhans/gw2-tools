import type { Metadata } from "next";
import { z } from "zod";

import { ToolEmptyState, WikiAttribution } from "@/components/empty-state";
import {
  CheckboxField,
  FilterForm,
  SelectField,
  TextField,
} from "@/components/filter-form";
import { ItemLink } from "@/components/item-link";
import { Money, ProfitMoney } from "@/components/money";
import { PrecursorCalculator } from "@/components/precursor-calculator";
import {
  IngredientsList,
  SectionHeading,
  ToolHeader,
  listCellClassName,
  stickyFirstHeadClassName,
  stickyNameCellClassName,
} from "@/components/tool-ui";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DataTable,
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
      { rows: [], total: 0, limit: PAGE_SIZE, offset, datasetEmpty: true },
    ),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <ToolHeader
        title="Mystic Forge"
        description={
          <>
            Guaranteed-output forge recipes, priced per batch after fees.
            Gambling recipes are in the calculator below, using researched
            rates.
          </>
        }
        freshness={freshness}
      />

      <section
        aria-labelledby="forge-recipes-heading"
        className="flex flex-col gap-4"
      >
        <SectionHeading id="forge-recipes-heading">
          Deterministic recipes
        </SectionHeading>
        <FilterForm action="/forge" label="Forge recipe filters">
          <TextField
            label="Search output"
            id="forge-q"
            className="min-w-48 flex-1"
            type="search"
            name="q"
            defaultValue={params.q}
            placeholder="e.g. mystic clover, gift of…"
            maxLength={100}
          />
          <SelectField
            label="Sort"
            id="forge-sort"
            name="sort"
            defaultValue={params.sort}
            options={[
              { value: "profit", label: "Profit" },
              { value: "cost", label: "Batch cost" },
              { value: "name", label: "Name" },
            ]}
          />
          <CheckboxField
            name="profitable"
            label="Profitable only"
            defaultChecked={params.profitable}
          />
        </FilterForm>

        {page.total === 0 ? (
          <ToolEmptyState
            freshnessStatus={freshness.status}
            datasetEmpty={page.datasetEmpty}
            noDataTitle="No forge recipes yet"
            noDataMessage="Mystic Forge recipes have not loaded yet. Rows appear once forge recipes are imported and their ingredients are priced."
            noMatchTitle="No forge recipes match"
            noMatchMessage="Try a different search, or clear the profitable-only filter."
          />
        ) : (
          <>
            <DataTable
              className="min-w-[48rem]"
              pagination={{
                mode: "server",
                basePath: "/forge",
                params: {
                  q: params.q || undefined,
                  profitable: params.profitable ? "true" : undefined,
                  sort: params.sort === "profit" ? undefined : params.sort,
                },
                page: params.page,
                total: page.total,
                pageSize: PAGE_SIZE,
                noun: "forge recipe",
              }}
            >
              <TableHeader>
                <TableRow>
                  <TableHead className={stickyFirstHeadClassName}>
                    Output
                  </TableHead>
                  <TableHead>Ingredients (per batch)</TableHead>
                  <TableHead className="text-right">Batch cost</TableHead>
                  <TableHead className="text-right">Sell value</TableHead>
                  <TableHead className="text-right">Profit / batch</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.rows.map((row) => (
                  <TableRow key={row.forgeRecipeId}>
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
                      <ProfitMoney copper={row.profit} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </DataTable>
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
