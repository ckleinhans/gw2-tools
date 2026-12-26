import type { Metadata } from "next";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import {
  FilterForm,
  NumberField,
  SelectField,
  TextField,
} from "@/components/filter-form";
import { ItemLink } from "@/components/item-link";
import { Money, ProfitMoney } from "@/components/money";
import {
  NoteCallout,
  PercentCell,
  ToolHeader,
  stickyFirstHeadClassName,
  stickyNameCellClassName,
} from "@/components/tool-ui";
import {
  DataTable,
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
import { deltaEmptyReason, listDelta } from "@/server/tools-market";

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
  minDemand: optionalIntParam(0, 1_000_000_000),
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
          // Same thin-market guard as Spread: both default 10.
          minSellQuantity: params.minQuantity ?? 10,
          minBuyQuantity: params.minDemand ?? 10,
          sort: params.sort,
          limit: PAGE_SIZE,
          offset,
        }),
      {
        rows: [],
        total: 0,
        limit: PAGE_SIZE,
        offset,
        datasetEmpty: true,
        history: {
          oldestBucketAt: null,
          newestBucketAt: null,
          pricedItemCount: 0,
        },
        fallbackReference: false,
      },
    ),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <ToolHeader
        title="Price delta"
        description={
          <>
            Sell-price change versus about{" "}
            {params.window === "1d"
              ? "a day"
              : params.window === "7d"
                ? "a week"
                : "a month"}{" "}
            ago, in percent and coin. Combo sort balances both.
          </>
        }
        freshness={freshness}
      />

      <FilterForm action="/delta" label="Delta filters">
        <TextField
          label="Search item"
          id="delta-q"
          className="min-w-48 flex-1"
          type="search"
          name="q"
          defaultValue={params.q}
          placeholder="e.g. ectoplasm…"
          maxLength={100}
        />
        <SelectField
          label="Window"
          id="delta-window"
          name="window"
          defaultValue={params.window}
          options={[
            { value: "1d", label: "1 day" },
            { value: "7d", label: "7 days" },
            { value: "30d", label: "30 days" },
          ]}
        />
        <SelectField
          label="Direction"
          id="delta-direction"
          name="direction"
          defaultValue={params.direction}
          options={[
            { value: "all", label: "All" },
            { value: "up", label: "Rising" },
            { value: "down", label: "Falling" },
          ]}
        />
        <NumberField
          label="Min |change| %"
          id="delta-min-percent"
          name="minPercent"
          defaultValue={params.minPercent ?? ""}
          min={0}
          step="any"
          inputClassName="w-28"
        />
        <NumberField
          label="Min reference (copper)"
          id="delta-min-ref"
          name="minReference"
          defaultValue={params.minReference ?? ""}
          min={0}
          inputClassName="w-36"
        />
        <NumberField
          label="Min supply"
          id="delta-min-supply"
          name="minQuantity"
          defaultValue={params.minQuantity ?? 10}
          min={0}
          inputClassName="w-28"
        />
        <NumberField
          label="Min demand"
          id="delta-min-demand"
          name="minDemand"
          defaultValue={params.minDemand ?? 10}
          min={0}
          inputClassName="w-28"
        />
        <SelectField
          label="Sort"
          id="delta-sort"
          name="sort"
          defaultValue={params.sort}
          options={[
            { value: "percent-desc", label: "% change, high first" },
            { value: "percent-asc", label: "% change, low first" },
            { value: "abs-desc", label: "Absolute change" },
            { value: "combo", label: "Combo score" },
            { value: "name", label: "Name" },
          ]}
        />
      </FilterForm>

      {page.total === 0 ? (
        <DeltaEmptyState
          freshnessStatus={freshness.status}
          window={params.window}
          history={page.history}
        />
      ) : (
        <>
          {page.fallbackReference && page.history.oldestBucketAt && (
            <NoteCallout title="History is still building up">
              <p>
                Price history only goes back to{" "}
                {formatDateTime(page.history.oldestBucketAt)} (
                {formatAge(page.history.oldestBucketAt)}), so there is no{" "}
                {params.window} reference yet. Rows compare against the oldest
                bucket available instead; the reference age column shows how old
                each comparison really is. Full {params.window} comparisons
                appear once history covers the window.
              </p>
            </NoteCallout>
          )}
          <DataTable
            className="min-w-[60rem]"
            pagination={{
              mode: "server",
              basePath: "/delta",
              params: {
                q: params.q || undefined,
                window: params.window === "7d" ? undefined : params.window,
                direction:
                  params.direction === "all" ? undefined : params.direction,
                minPercent: params.minPercent?.toString(),
                minReference: params.minReference?.toString(),
                minQuantity:
                  params.minQuantity === undefined || params.minQuantity === 10
                    ? undefined
                    : params.minQuantity.toString(),
                minDemand:
                  params.minDemand === undefined || params.minDemand === 10
                    ? undefined
                    : params.minDemand.toString(),
                sort: params.sort === "percent-desc" ? undefined : params.sort,
              },
              page: params.page,
              total: page.total,
              pageSize: PAGE_SIZE,
              noun: "item",
            }}
          >
            <TableHeader>
              <TableRow>
                <TableHead className={stickyFirstHeadClassName}>Item</TableHead>
                <TableHead className="text-right">Sell now</TableHead>
                <TableHead className="text-right">Supply</TableHead>
                <TableHead className="text-right">Demand</TableHead>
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
                  <TableCell className={stickyNameCellClassName}>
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
                  <TableCell className="text-right tabular-nums">
                    {formatCount(row.buyQuantity)}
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
                    <ProfitMoney copper={row.absolute} />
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
          </DataTable>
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

function DeltaEmptyState({
  freshnessStatus,
  window,
  history,
}: {
  freshnessStatus: string;
  window: string;
  history: {
    oldestBucketAt: string | null;
    newestBucketAt: string | null;
    pricedItemCount: number;
  };
}) {
  if (freshnessStatus === "unavailable") {
    return (
      <EmptyState title="Price history unavailable">
        Can&apos;t reach the database right now. Try again in a bit.
      </EmptyState>
    );
  }
  const reason = deltaEmptyReason(history);
  if (reason === "no-history") {
    return (
      <EmptyState title="No price history yet">
        This page compares today&apos;s sell price against an earlier recorded
        price, and no prices have been recorded yet. The first rows appear once
        price recording has run and the oldest bucket is at least an hour old;
        full {window} comparisons need {window} of history.
      </EmptyState>
    );
  }
  if (reason === "history-too-young" && history.oldestBucketAt) {
    const readyAt = new Date(
      new Date(history.oldestBucketAt).getTime() + 60 * 60 * 1000,
    ).toISOString();
    return (
      <EmptyState title="Price history is still accumulating">
        Recording started {formatDateTime(history.oldestBucketAt)} (
        {formatAge(history.oldestBucketAt)}), so there is nothing old enough to
        compare against yet. The first comparisons appear around{" "}
        {formatDateTime(readyAt)}, once the oldest bucket is an hour old, and
        they get more meaningful as history builds toward the full {window}{" "}
        window.
      </EmptyState>
    );
  }
  if (reason === "no-current-prices") {
    return (
      <EmptyState title="No current prices yet">
        Price history exists
        {history.oldestBucketAt
          ? ` back to ${formatDateTime(history.oldestBucketAt)}`
          : ""}
        , but no tradable item has a current sell price to compare. Rows appear
        once current prices are in.
      </EmptyState>
    );
  }
  return (
    <EmptyState title="No items match">
      Price history goes back to{" "}
      {history.oldestBucketAt
        ? `${formatDateTime(history.oldestBucketAt)} (${formatAge(history.oldestBucketAt)})`
        : "an unknown point"}
      , but nothing matches these filters. Try clearing the search, direction,
      or minimum-change filters.
    </EmptyState>
  );
}
