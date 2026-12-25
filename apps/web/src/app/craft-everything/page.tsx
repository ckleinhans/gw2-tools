import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  FilterField,
  FilterForm,
  NoteCallout,
  ToolHeader,
  nameCellClassName,
  stickyFirstCellClassName,
  stickyFirstHeadClassName,
  selectClassName,
} from "@/components/tool-ui";
import { Button } from "@/components/ui/button";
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
import { formatCount } from "@/lib/format";
import { DISCIPLINES, type CraftEverythingData } from "@/lib/tool-types";
import { singleParams, type RawSearchParams } from "@/lib/tool-params";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";
import { getCraftEverything } from "@/server/tools-market";

export const metadata: Metadata = {
  title: "Craft everything",
  description:
    "Guild Wars 2 discipline overview, cheapest known recipe per rating " +
    "band, and the cost of crafting every output once (unofficial).",
};
export const revalidate = 60;

const paramsSchema = z.object({
  discipline: z.enum(["", ...DISCIPLINES]).catch(""),
});

const EMPTY: CraftEverythingData = {
  disciplines: [],
  bands: [],
  craftAllOnceCost: null,
  craftableOutputs: 0,
  pricedOutputs: 0,
};

export default async function CraftEverythingPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = paramsSchema.parse(singleParams(await searchParams));
  const db = getDb();
  const [data, freshness] = await Promise.all([
    safe(
      "craft-everything",
      () => getCraftEverything(db, params.discipline || undefined),
      EMPTY,
    ),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);
  const coverage =
    data.craftableOutputs > 0
      ? Math.round((data.pricedOutputs / data.craftableOutputs) * 100)
      : null;

  return (
    <div className="flex flex-col gap-6">
      <ToolHeader
        title="Craft everything"
        description={
          <>
            Recipe counts, cheapest craft per rating band, and the cost to craft
            everything once.
          </>
        }
        freshness={freshness}
      />

      <NoteCallout title="Not a leveling guide">
        <p>
          The database has recipes, ratings, and prices, but no discovery or
          experience data, so a true cheapest leveling path cannot be computed
          from it. The band table shows the cheapest known recipe whose minimum
          rating falls in each band — a cost floor and a starting point, not a
          claim that crafting it repeatedly is the fastest or cheapest way to
          gain rating. Account-bound unlocks, time-gated recipes, and your
          existing materials are also not modeled here; use the{" "}
          <Link href="/craft" className="underline underline-offset-2">
            craft list
          </Link>{" "}
          for a concrete shopping list.
        </p>
      </NoteCallout>

      {data.disciplines.length === 0 ? (
        <EmptyState title="No discipline data yet">
          {freshness.status === "unavailable"
            ? "Can't reach the database right now. Try again in a bit."
            : "No discipline data yet. It shows up once recipes and prices are in."}
        </EmptyState>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Craft every output once</CardTitle>
              <CardDescription>
                Sum of cheapest craft cost over every distinct recipe output.
                Intermediates are counted at their own craft cost as well as
                inside their parents, so this is an everything-once tally, not a
                shopping list.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border px-3 py-2">
                  <dt className="text-xs text-muted-foreground">
                    Total cheapest-craft cost
                  </dt>
                  <dd className="mt-0.5 font-medium">
                    <Money copper={data.craftAllOnceCost} />
                  </dd>
                </div>
                <div className="rounded-xl border px-3 py-2">
                  <dt className="text-xs text-muted-foreground">
                    Distinct craftable outputs
                  </dt>
                  <dd className="mt-0.5 font-medium tabular-nums">
                    {formatCount(data.craftableOutputs)}
                  </dd>
                </div>
                <div className="rounded-xl border px-3 py-2">
                  <dt className="text-xs text-muted-foreground">
                    Outputs with a priced craft route
                  </dt>
                  <dd className="mt-0.5 font-medium tabular-nums">
                    {formatCount(data.pricedOutputs)}
                    {coverage !== null && ` (${coverage}%)`}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <section
            aria-labelledby="disciplines-heading"
            className="flex flex-col gap-3"
          >
            <h2 id="disciplines-heading" className="text-xl font-semibold">
              Disciplines
            </h2>
            <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
              <Table className="min-w-[52rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead className={stickyFirstHeadClassName}>
                      Discipline
                    </TableHead>
                    <TableHead className="text-right">Recipes</TableHead>
                    <TableHead className="text-right">Outputs</TableHead>
                    <TableHead className="text-right">Rating range</TableHead>
                    <TableHead className="text-right">
                      Profitable outputs
                    </TableHead>
                    <TableHead>Best craft profit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.disciplines.map((row) => (
                    <TableRow key={row.discipline}>
                      <TableCell
                        className={`font-medium ${stickyFirstCellClassName}`}
                      >
                        {row.discipline}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCount(row.recipeCount)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCount(row.outputCount)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.minRating}–{row.maxRating}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCount(row.profitableCount)}
                      </TableCell>
                      <TableCell className={nameCellClassName}>
                        {row.bestProfitItemId !== null &&
                        row.bestProfitItemName ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <ItemLink
                              id={row.bestProfitItemId}
                              name={row.bestProfitItemName}
                              icon={row.bestProfitItemIcon}
                              rarity={row.bestProfitItemRarity}
                            />
                            <Money copper={row.bestProfit} signed />
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="text-sm text-muted-foreground">
              Recipes with no discipline (forge-style or unrestricted) are not
              counted in this table. Profitable means cheapest craft cost below
              net sell value at last compute.
            </p>
          </section>

          <section
            aria-labelledby="bands-heading"
            className="flex flex-col gap-3"
          >
            <h2 id="bands-heading" className="text-xl font-semibold">
              Cheapest known recipe per rating band
            </h2>
            <FilterForm action="/craft-everything" label="Discipline filter">
              <FilterField label="Discipline" htmlFor="ce-discipline">
                <select
                  id="ce-discipline"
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
            </FilterForm>
            {data.bands.length === 0 ? (
              <EmptyState title="No priced band recipes">
                Band recipes need a computed cheapest-craft cost; they appear
                after compute prices the catalog.
              </EmptyState>
            ) : (
              <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
                <Table className="min-w-[52rem]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className={stickyFirstHeadClassName}>
                        Discipline
                      </TableHead>
                      <TableHead className="text-right">Band</TableHead>
                      <TableHead>Cheapest recipe output</TableHead>
                      <TableHead className="text-right">Min rating</TableHead>
                      <TableHead className="text-right">Craft cost</TableHead>
                      <TableHead className="text-right">Profit</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.bands.map((row) => (
                      <TableRow
                        key={`${row.discipline}-${row.bandStart}-${row.recipeId}`}
                      >
                        <TableCell
                          className={`font-medium ${stickyFirstCellClassName}`}
                        >
                          {row.discipline}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {row.bandStart}–{row.bandEnd}
                        </TableCell>
                        <TableCell className={nameCellClassName}>
                          <ItemLink
                            id={row.outputItemId}
                            name={row.outputName}
                            icon={row.outputIcon}
                            rarity={row.outputRarity}
                          />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {row.minRating}
                        </TableCell>
                        <TableCell className="text-right">
                          <Money copper={row.costToCraft} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Money copper={row.profit} signed />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            <div>
              <Button asChild variant="outline" size="sm">
                <Link href="/recipes?sort=profit">
                  Browse profitable recipes
                </Link>
              </Button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
