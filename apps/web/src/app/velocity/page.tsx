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
import { formatCount } from "@/lib/format";
import {
  PAGE_SIZE,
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
import {
  VELOCITY_CANDIDATE_LIMIT,
  listVelocity,
  type VelocityPage,
} from "@/server/velocity";

export const metadata: Metadata = {
  title: "Velocity estimates",
  description:
    "Guild Wars 2 items moving fastest, estimated from how listed " +
    "quantities change over time. Estimates, not observed sales " +
    "(unofficial).",
};
export const revalidate = 60;

const paramsSchema = z.object({
  q: queryParam,
  window: z.enum(["1", "3", "7"]).catch("3"),
  sort: z.enum(["total", "sold", "bought", "spread", "name"]).catch("total"),
  minPerDay: optionalNumberParam(0, 10_000_000),
  confidence: z.enum(["any", "low", "medium", "high"]).catch("any"),
  page: pageParam,
});

/** Units/day at a readable precision: whole numbers once they are big. */
function formatRate(value: number): string {
  if (value >= 100) return formatCount(Math.round(value));
  if (value >= 10) return value.toFixed(1);
  if (value > 0) return value.toFixed(2);
  return "0";
}

const CONFIDENCE_LABEL: Record<string, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
  insufficient: "Too thin",
};

export default async function VelocityPageRoute({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = paramsSchema.parse(singleParams(await searchParams));
  const windowDays = Number(params.window) as 1 | 3 | 7;
  const offset = (params.page - 1) * PAGE_SIZE;
  const db = getDb();
  const empty: VelocityPage = {
    rows: [],
    total: 0,
    limit: PAGE_SIZE,
    offset,
    windowDays,
    candidatesConsidered: 0,
    candidatesCapped: false,
    thinCandidates: 0,
    historyEarliestAt: null,
    historyLatestAt: null,
  };
  const [page, freshness] = await Promise.all([
    safe(
      "velocity",
      () =>
        listVelocity(db, {
          q: params.q,
          windowDays,
          sort: params.sort,
          ...(params.minPerDay !== undefined
            ? { minTotalPerDay: params.minPerDay }
            : {}),
          minConfidence: params.confidence,
          limit: PAGE_SIZE,
          offset,
        }),
      empty,
    ),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);

  const historySpanHours =
    page.historyEarliestAt && page.historyLatestAt
      ? (Date.parse(page.historyLatestAt) -
          Date.parse(page.historyEarliestAt)) /
        3_600_000
      : null;

  return (
    <div className="flex flex-col gap-4">
      <ToolHeader
        title="Velocity estimates"
        description={
          <>
            Which items are actually moving? Nobody publishes trading-post
            sales, so this estimates them from the one signal available: how the
            total listed quantity changes between hourly snapshots. When sell
            listings shrink, units probably sold. When buy orders shrink, units
            probably changed hands the other way.
          </>
        }
        freshness={freshness}
      />

      <NoteCallout title="Read this before trusting a number">
        <p>
          These are{" "}
          <strong>estimates from quantity changes, not actual sales</strong>. A
          listing that expires or gets delisted looks exactly like a sale here,
          and a cancelled buy order looks like a fill. Restocking hides real
          movement, so busy items with constant relisting read low. Treat
          units/day as &ldquo;roughly this much churn&rdquo;, compare items
          against each other, and check the confidence column before betting
          coin on any single figure.
        </p>
      </NoteCallout>

      <FilterForm action="/velocity" label="Velocity filters">
        <FilterField
          label="Search item"
          htmlFor="velocity-q"
          className="min-w-48 flex-1"
        >
          <Input
            id="velocity-q"
            name="q"
            type="search"
            defaultValue={params.q}
            placeholder="e.g. ectoplasm…"
            maxLength={100}
          />
        </FilterField>
        <FilterField label="Window" htmlFor="velocity-window">
          <select
            id="velocity-window"
            name="window"
            defaultValue={params.window}
            className={selectClassName}
          >
            <option value="1">Last day</option>
            <option value="3">Last 3 days</option>
            <option value="7">Last 7 days</option>
          </select>
        </FilterField>
        <FilterField label="Min total units/day" htmlFor="velocity-min">
          <Input
            id="velocity-min"
            name="minPerDay"
            type="number"
            step="any"
            min={0}
            defaultValue={params.minPerDay ?? ""}
            className="w-32"
          />
        </FilterField>
        <FilterField label="Confidence" htmlFor="velocity-confidence">
          <select
            id="velocity-confidence"
            name="confidence"
            defaultValue={params.confidence}
            className={selectClassName}
          >
            <option value="any">Any</option>
            <option value="low">Low or better</option>
            <option value="medium">Medium or better</option>
            <option value="high">High only</option>
          </select>
        </FilterField>
        <FilterField label="Sort" htmlFor="velocity-sort">
          <select
            id="velocity-sort"
            name="sort"
            defaultValue={params.sort}
            className={selectClassName}
          >
            <option value="total">Total movement</option>
            <option value="sold">Sold/day</option>
            <option value="bought">Bought/day</option>
            <option value="spread">Spread</option>
            <option value="name">Name</option>
          </select>
        </FilterField>
      </FilterForm>

      {page.total === 0 ? (
        <EmptyState
          title={
            freshness.status === "unavailable"
              ? "No price history yet"
              : historySpanHours === null
                ? "No price history yet"
                : "Nothing to rate yet"
          }
        >
          {freshness.status === "unavailable"
            ? "Can't reach the database right now. Try again in a bit."
            : historySpanHours === null
              ? "Velocity needs hourly quantity snapshots, and none have been recorded in this window yet. It fills in on its own as prices are collected."
              : historySpanHours < 6
                ? `Only about ${Math.max(1, Math.round(historySpanHours))} hour${historySpanHours >= 2 ? "s" : ""} of snapshots so far in this window — too thin to estimate a daily rate without making it up. Check back once a few more hours have accumulated.`
                : "No items match these filters with enough history to rate. Try a wider window or looser filters."}
        </EmptyState>
      ) : (
        <>
          <div className="scrollbar-thin overflow-x-auto rounded-xl border">
            <Table className="min-w-[72rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Sold/day est.</TableHead>
                  <TableHead className="text-right">Bought/day est.</TableHead>
                  <TableHead className="text-right">Total/day est.</TableHead>
                  <TableHead className="text-right">Supply</TableHead>
                  <TableHead className="text-right">Demand</TableHead>
                  <TableHead className="text-right">Days of supply</TableHead>
                  <TableHead className="text-right">Buy order</TableHead>
                  <TableHead className="text-right">Sell list</TableHead>
                  <TableHead className="text-right">Spread</TableHead>
                  <TableHead className="text-right">Confidence</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.rows.map((row) => (
                  <TableRow key={row.itemId}>
                    <TableCell className="max-w-0">
                      <ItemLink
                        id={row.itemId}
                        name={row.name}
                        icon={row.icon}
                        rarity={row.rarity}
                      />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatRate(row.soldPerDay)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatRate(row.boughtPerDay)}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {formatRate(row.totalPerDay)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(row.supply)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(row.demand)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.daysOfSupply === null
                        ? "—"
                        : row.daysOfSupply >= 100
                          ? formatCount(Math.round(row.daysOfSupply))
                          : row.daysOfSupply.toFixed(1)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.buyPrice} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.sellPrice} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.spread} />{" "}
                      <PercentCell value={row.spreadFraction} fraction />
                    </TableCell>
                    <TableCell
                      className="text-right whitespace-nowrap"
                      title={`${row.sampleCount} hourly snapshots over ${row.spanHours.toFixed(1)} hours, ${Math.round(row.coverage * 100)}% of that span counted`}
                    >
                      {CONFIDENCE_LABEL[row.confidence] ?? row.confidence}
                      <span className="text-muted-foreground">
                        {" "}
                        · {row.sampleCount} samples
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            basePath="/velocity"
            params={{
              q: params.q || undefined,
              window: params.window === "3" ? undefined : params.window,
              sort: params.sort === "total" ? undefined : params.sort,
              minPerDay: params.minPerDay?.toString(),
              confidence:
                params.confidence === "any" ? undefined : params.confidence,
            }}
            page={params.page}
            total={page.total}
            pageSize={PAGE_SIZE}
            noun="item"
          />
          <NoteCallout title="How this is estimated">
            <p>
              Every hour the site records how many units are listed for sale
              (supply) and how many buy orders are open (demand). Between
              snapshots, a drop in supply counts toward sold/day and a drop in
              demand toward bought/day; increases count as zero, because a
              restock tells us nothing about how much sold underneath it. Gaps
              longer than a few hours are skipped entirely rather than guessed
              across. Confidence rises with more snapshots, a longer span, and
              fewer gaps, and is capped when restocking dwarfs the counted
              movement.
            </p>
            <p>
              To keep the page fast, only the{" "}
              {formatCount(VELOCITY_CANDIDATE_LIMIT)} items with the largest
              quantity movement in the window are rated
              {page.candidatesCapped
                ? " (that cap was hit, so slower items are not in this table)"
                : ""}
              ; searching by name rates matches directly.
              {page.thinCandidates > 0
                ? ` ${formatCount(page.thinCandidates)} candidate${page.thinCandidates === 1 ? " was" : "s were"} dropped for having too little history to rate honestly.`
                : ""}
            </p>
          </NoteCallout>
        </>
      )}
    </div>
  );
}
