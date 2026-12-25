import type { Metadata } from "next";
import { z } from "zod";

import { ToolEmptyState, WikiAttribution } from "@/components/empty-state";
import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  CheckboxField,
  DropsDetails,
  FilterField,
  FilterForm,
  NoteCallout,
  Pagination,
  ToolHeader,
  listCellClassName,
  stickyFirstHeadClassName,
  stickyNameCellClassName,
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
import { formatCount } from "@/lib/format";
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
import { listContainers } from "@/server/tools-ev";

export const metadata: Metadata = {
  title: "Bags & containers",
  description:
    "Expected contents value versus acquisition cost for Guild Wars 2 " +
    "bags and containers (unofficial).",
};
export const revalidate = 60;

const paramsSchema = z.object({
  q: queryParam,
  profitable: boolParam(false),
  sort: z.enum(["profit", "ev", "name"]).catch("profit"),
  page: pageParam,
});

export default async function BagsPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = paramsSchema.parse(singleParams(await searchParams));
  const offset = (params.page - 1) * PAGE_SIZE;
  const db = getDb();
  const [page, freshness] = await Promise.all([
    safe(
      "bags",
      () =>
        listContainers(db, {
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
    <div className="flex flex-col gap-4">
      <ToolHeader
        title="Bags & containers"
        description={
          <>
            Contents valued by expected value (EV) from recorded drop rates. EV
            above cost pays off over time, not per bag.
          </>
        }
        freshness={freshness}
      />

      <FilterForm action="/bags" label="Bag filters">
        <FilterField
          label="Search container"
          htmlFor="bags-q"
          className="min-w-48 flex-1"
        >
          <Input
            id="bags-q"
            name="q"
            type="search"
            defaultValue={params.q}
            placeholder="e.g. bag of gear, champion…"
            maxLength={100}
          />
        </FilterField>
        <FilterField label="Sort" htmlFor="bags-sort">
          <select
            id="bags-sort"
            name="sort"
            defaultValue={params.sort}
            className={selectClassName}
          >
            <option value="profit">Profit</option>
            <option value="ev">Expected value</option>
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
        <ToolEmptyState
          freshnessStatus={freshness.status}
          datasetEmpty={page.datasetEmpty}
          noDataTitle="No container data yet"
          noDataMessage="Bag and container drop data has not loaded yet. Rows appear once container contents are imported and priced."
          noMatchTitle="No containers match"
          noMatchMessage="Try a different search, or clear the profitable-only filter."
        />
      ) : (
        <>
          <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
            <Table className="min-w-[48rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className={stickyFirstHeadClassName}>
                    Container
                  </TableHead>
                  <TableHead>Contents (expected)</TableHead>
                  <TableHead className="text-right">Expected value</TableHead>
                  <TableHead className="text-right">Container cost</TableHead>
                  <TableHead className="text-right">Profit</TableHead>
                  <TableHead className="text-right">Min sample</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.rows.map((row) => (
                  <TableRow key={row.containerItemId}>
                    <TableCell className={stickyNameCellClassName}>
                      <ItemLink
                        id={row.containerItemId}
                        name={row.name}
                        icon={row.icon}
                        rarity={row.rarity}
                      />
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        sources: {row.source} · {row.confidence} confidence
                        {row.stale ? " · stale yields" : ""}
                      </p>
                    </TableCell>
                    <TableCell className={listCellClassName}>
                      <DropsDetails drops={row.drops} />
                      {row.missingYieldContents > 0 && (
                        <Badge variant="warning" className="mt-1">
                          {row.missingYieldContents} known content
                          {row.missingYieldContents === 1 ? "" : "s"} without
                          yield data — EV partial
                        </Badge>
                      )}
                      {row.unpricedDrops > 0 && (
                        <Badge variant="warning" className="mt-1">
                          {row.unpricedDrops} unpriced drop
                          {row.unpricedDrops === 1 ? "" : "s"} — EV partial
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.expectedValue} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.containerCost} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.profit} signed />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(row.minSampleSize)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            basePath="/bags"
            params={{
              q: params.q || undefined,
              profitable: params.profitable ? "true" : undefined,
              sort: params.sort === "profit" ? undefined : params.sort,
            }}
            page={params.page}
            total={page.total}
            pageSize={PAGE_SIZE}
            noun="container"
          />
          <NoteCallout title="Drop rates are estimates">
            <p>
              Drop rates come from players opening lots of bags and writing down
              what fell out. When several sources describe the same drop, the
              table resolves them to one yield instead of adding them together,
              and each row names its sources and confidence. Small samples (see
              the min sample column) mean shakier numbers. And remember, one
              opening almost never gives you the average. That is the whole
              point of an average.
            </p>
          </NoteCallout>
        </>
      )}
      <WikiAttribution />
    </div>
  );
}
