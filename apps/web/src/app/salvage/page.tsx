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
  nameCellClassName,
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
import { listSalvage } from "@/server/tools-ev";

export const metadata: Metadata = {
  title: "Salvage expected value",
  description:
    "Guild Wars 2 salvage expected value by item, rarity, and kit " +
    "(unofficial).",
};
export const revalidate = 60;

const RARITIES = [
  "Junk",
  "Basic",
  "Fine",
  "Masterwork",
  "Rare",
  "Exotic",
  "Ascended",
  "Legendary",
] as const;

const paramsSchema = z.object({
  q: queryParam,
  rarity: z.enum(["", ...RARITIES]).catch(""),
  profitable: boolParam(false),
  sort: z.enum(["profit", "net", "ev", "name"]).catch("profit"),
  page: pageParam,
});

export default async function SalvagePage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = paramsSchema.parse(singleParams(await searchParams));
  const offset = (params.page - 1) * PAGE_SIZE;
  const db = getDb();
  const [page, freshness] = await Promise.all([
    safe(
      "salvage",
      () =>
        listSalvage(db, {
          q: params.q,
          ...(params.rarity ? { rarity: params.rarity } : {}),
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
        title="Salvage expected value"
        description={
          <>
            Average material value (EV) versus item price plus one kit use.
            Single salvages vary.
          </>
        }
        freshness={freshness}
      />

      {page.datasetEmpty && (
        <NoteCallout title="Salvage rates are not loaded yet">
          <p>
            No salvage yield data has been imported yet, so this table is empty
            for now. Showing made-up numbers in the meantime would be worse than
            showing nothing.
          </p>
        </NoteCallout>
      )}

      <FilterForm action="/salvage" label="Salvage filters">
        <FilterField
          label="Search item, kit, or result"
          htmlFor="salvage-q"
          className="min-w-48 flex-1"
        >
          <Input
            id="salvage-q"
            name="q"
            type="search"
            defaultValue={params.q}
            placeholder="e.g. ectoplasm, rare armor…"
            maxLength={100}
          />
        </FilterField>
        <FilterField label="Rarity" htmlFor="salvage-rarity">
          <select
            id="salvage-rarity"
            name="rarity"
            defaultValue={params.rarity}
            className={selectClassName}
          >
            <option value="">All rarities</option>
            {RARITIES.map((rarity) => (
              <option key={rarity} value={rarity}>
                {rarity}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Sort" htmlFor="salvage-sort">
          <select
            id="salvage-sort"
            name="sort"
            defaultValue={params.sort}
            className={selectClassName}
          >
            <option value="profit">Profit</option>
            <option value="net">Net value</option>
            <option value="ev">Gross EV</option>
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
          noDataTitle="No salvage data yet"
          noDataMessage="This fills in once salvage yield research is imported; see the data-gap note above. Until then there is nothing to value, which is a data gap, not a filter problem."
          noMatchTitle="No salvage groups match"
          noMatchMessage="Try widening the rarity or profit filters, or clear the search."
        />
      ) : (
        <>
          <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
            <Table className="min-w-[72rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className={stickyFirstHeadClassName}>
                    Salvage target
                  </TableHead>
                  <TableHead>Kit</TableHead>
                  <TableHead>Results (expected)</TableHead>
                  <TableHead className="text-right">Gross EV</TableHead>
                  <TableHead className="text-right">Kit / use</TableHead>
                  <TableHead className="text-right">Net value</TableHead>
                  <TableHead className="text-right">Item cost</TableHead>
                  <TableHead className="text-right">Profit</TableHead>
                  <TableHead className="text-right">Min sample</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.rows.map((row, index) => (
                  <TableRow
                    key={`${row.itemId ?? row.itemType}-${row.kitItemId}-${index}`}
                  >
                    <TableCell className={stickyNameCellClassName}>
                      {row.itemId !== null && row.itemName ? (
                        <ItemLink
                          id={row.itemId}
                          name={row.itemName}
                          icon={row.itemIcon}
                          rarity={row.rarity}
                        />
                      ) : (
                        <span className="font-medium">
                          {row.itemType ?? "Any item"}
                          {row.rarity ? ` · ${row.rarity}` : ""}
                        </span>
                      )}
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        sources: {row.source} · {row.confidence} confidence
                        {row.stale ? " · stale yields" : ""}
                      </p>
                      {row.note && (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {row.note}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className={nameCellClassName}>
                      {row.kitItemId !== null && row.kitName ? (
                        <ItemLink
                          id={row.kitItemId}
                          name={row.kitName}
                          icon={row.kitIcon}
                          rarity={row.kitRarity}
                        />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className={listCellClassName}>
                      <DropsDetails drops={row.drops} />
                      {row.unpricedDrops > 0 && (
                        <Badge variant="warning" className="mt-1">
                          {row.unpricedDrops} unpriced result
                          {row.unpricedDrops === 1 ? "" : "s"} — EV partial
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.expectedValue} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.kitCostPerUse} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.netValue} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.itemCost} />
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
            basePath="/salvage"
            params={{
              q: params.q || undefined,
              rarity: params.rarity || undefined,
              profitable: params.profitable ? "true" : undefined,
              sort: params.sort === "profit" ? undefined : params.sort,
            }}
            page={params.page}
            total={page.total}
            pageSize={PAGE_SIZE}
            noun="salvage group"
          />
        </>
      )}
      <WikiAttribution />
    </div>
  );
}
