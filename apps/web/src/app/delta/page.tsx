import type { Metadata } from "next";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  FilterField,
  FilterForm,
  NoteCallout,
  Pagination,
  PercentCell,
  ToolHeader,
  nameCellClassName,
  selectClassName,
} from "@/components/tool-ui";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatAge, formatCount, formatDateTime } from "@/lib/format";
import {
  PAGE_SIZE,
  optionalIntParam,
  optionalNumberParam,
  pageParam,
  queryParam,
  singleParams,
  type RawSearchParams,
} from "@/lib/tool-params";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";
import { listDelta } from "@/server/tools-market";

export const metadata: Metadata = {
  title: "Price delta",
  description:
    "Guild Wars 2 sell-price movement over 1, 7, or 30 days for every " +
    "tradable item (unofficial).",
};
export const revalidate = 60;

const paramsSchema = z.object({
  q: queryParam,
  window: z.enum(["1d", "7d", "30d"]).catch("7d"),
  direction: z.enum(["all", "up", "down"]).catch("all"),
  minPercent: optionalNumberParam(0, 100_000),
  minReference: optionalIntParam(0, 1_000_000_000),
  minQuantity: optionalIntParam(0, 1_000_000_000),
  sort: z
    .enum(["percent-desc", "percent-asc", "abs-desc", "combo", "name"])
    .catch("percent-desc"),
  page: pageParam,
});

export default async function DeltaPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = paramsSchema.parse(singleParams(await searchParams));
  const offset = (params.page - 1) * PAGE_SIZE;
  const db = getDb();
  const [page, freshness] = await Promise.all([
    safe(
      "delta",
      () =>
        listDelta(db, {
          q: params.q,
          window: params.window,
          direction: params.direction,
          ...(params.minPercent !== undefined
            ? { minPercent: params.minPercent }
            : {}),
          ...(params.minReference !== undefined
            ? { minReferencePrice: params.minReference }
            : {}),
          ...(params.minQuantity !== undefined
            ? { minSellQuantity: params.minQuantity }
            : {}),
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
        title="Price delta"
        description={
          <>
            Sell-price movement versus a reference bucket about{" "}
            {params.window === "1d"
              ? "a day"
              : params.window === "7d"
                ? "a week"
                : "a month"}{" "}
            ago. Delta is just the change: how far the sell price moved, in
            percent and in coin. Useful for spotting items heating up after a
            patch, or cooling off. The combo sort mixes percent and absolute
            change, so a 200% jump on a 3-copper item does not outrank a move
            that actually matters.
          </>
        }
        freshness={freshness}
      />

      <FilterForm action="/delta" label="Delta filters">
        <FilterField
          label="Search item"
          htmlFor="delta-q"
          className="min-w-48 flex-1"
        >
          <Input
            id="delta-q"
            name="q"
            type="search"
            defaultValue={params.q}
            placeholder="e.g. ectoplasm…"
            maxLength={100}
          />
        </FilterField>
        <FilterField label="Window" htmlFor="delta-window">
          <select
            id="delta-window"
            name="window"
            defaultValue={params.window}
            className={selectClassName}
          >
            <option value="1d">1 day</option>
            <option value="7d">7 days</option>
            <option value="30d">30 days</option>
          </select>
        </FilterField>
        <FilterField label="Direction" htmlFor="delta-direction">
          <select
            id="delta-direction"
            name="direction"
            defaultValue={params.direction}
            className={selectClassName}
          >
            <option value="all">All</option>
            <option value="up">Rising</option>
            <option value="down">Falling</option>
          </select>
        </FilterField>
        <FilterField label="Min |change| %" htmlFor="delta-min-percent">
          <Input
            id="delta-min-percent"
            name="minPercent"
            type="number"
            step="any"
            min={0}
            defaultValue={params.minPercent ?? ""}
            className="w-28"
          />
        </FilterField>
        <FilterField label="Min reference (copper)" htmlFor="delta-min-ref">
          <Input
            id="delta-min-ref"
            name="minReference"
            type="number"
            min={0}
            defaultValue={params.minReference ?? ""}
            className="w-36"
          />
        </FilterField>
        <FilterField label="Min sell qty" htmlFor="delta-min-qty">
          <Input
            id="delta-min-qty"
            name="minQuantity"
            type="number"
            min={0}
            defaultValue={params.minQuantity ?? ""}
            className="w-28"
          />
        </FilterField>
        <FilterField label="Sort" htmlFor="delta-sort">
          <select
            id="delta-sort"
            name="sort"
            defaultValue={params.sort}
            className={selectClassName}
          >
            <option value="percent-desc">% change, high first</option>
            <option value="percent-asc">% change, low first</option>
            <option value="abs-desc">Absolute change</option>
            <option value="combo">Combo score</option>
            <option value="name">Name</option>
          </select>
        </FilterField>
      </FilterForm>

      {page.total === 0 ? (
        <EmptyState
          title={
            freshness.status !== "ok"
              ? "No price history yet"
              : "No items match"
          }
        >
          {freshness.status === "unavailable"
            ? "Can't reach the database right now. Try again in a bit."
            : freshness.status === "empty"
              ? "This needs price history, which builds up over time. Nothing to compare yet."
              : `No reference bucket exists about ${params.window} back for these filters yet — history is still accumulating, or the filters are too tight.`}
        </EmptyState>
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border">
            <Table className="min-w-[60rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Sell now</TableHead>
                  <TableHead className="text-right">Sell qty</TableHead>
                  <TableHead className="text-right">Reference</TableHead>
                  <TableHead className="text-right">Reference age</TableHead>
                  <TableHead className="text-right">Change</TableHead>
                  <TableHead className="text-right">% change</TableHead>
                  <TableHead className="text-right">Combo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.rows.map((row) => (
                  <TableRow key={row.itemId}>
                    <TableCell className={nameCellClassName}>
                      <ItemLink
                        id={row.itemId}
                        name={row.name}
                        icon={row.icon}
                        rarity={row.rarity}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.currentSellPrice} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(row.sellQuantity)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.referenceSellPrice} />
                    </TableCell>
                    <TableCell className="text-right">
                      <time
                        dateTime={row.referenceAt}
                        title={formatDateTime(row.referenceAt)}
                        className="text-muted-foreground"
                      >
                        {formatAge(row.referenceAt)}
                      </time>
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.absolute} signed />
                    </TableCell>
                    <TableCell className="text-right">
                      <PercentCell value={row.percent} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.combo.toFixed(1)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            basePath="/delta"
            params={{
              q: params.q || undefined,
              window: params.window === "7d" ? undefined : params.window,
              direction:
                params.direction === "all" ? undefined : params.direction,
              minPercent: params.minPercent?.toString(),
              minReference: params.minReference?.toString(),
              minQuantity: params.minQuantity?.toString(),
              sort: params.sort === "percent-desc" ? undefined : params.sort,
            }}
            page={params.page}
            total={page.total}
            pageSize={PAGE_SIZE}
            noun="item"
          />
          <NoteCallout title="How the comparison works">
            <p>
              Prices are recorded in buckets over time, and the comparison point
              is the bucket closest to the window you picked. If the site has
              not been collecting prices that long yet, it compares against the
              oldest bucket it has. The reference age column tells you how old
              each comparison really is, so a “7 day” change on a two-day-old
              database does not fool you.
            </p>
          </NoteCallout>
        </>
      )}
    </div>
  );
}
