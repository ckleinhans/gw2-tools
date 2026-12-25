"use client";

import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";

import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount, formatFractionPercent } from "@/lib/format";
import { liquidity } from "@/lib/liquidity";
import type { MetricKind, RankingRow } from "@/lib/types";
import { cn } from "@/lib/utils";

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric },
});

const helper = createColumnHelper<typeof features, RankingRow>();

function MetricValue({
  metric,
  kind,
}: {
  metric: number | null;
  kind: MetricKind;
}) {
  if (kind === "copper") {
    return (
      <Money copper={metric === null ? null : Math.round(metric)} signed />
    );
  }
  // Non-copper ranking metrics are fractions (1 = 100%): ROI and the
  // front-page delta categories alike (worker materialization units).
  const text = formatFractionPercent(metric);
  return (
    <span
      className={cn(
        "whitespace-nowrap tabular-nums",
        metric !== null && metric > 0 && "text-profit",
        metric !== null && metric < 0 && "text-loss",
      )}
    >
      {text}
    </span>
  );
}

/**
 * Sortable rankings table (TanStack Table v9, semantic <table>).
 * Server materializes top 25 per category; the front page shows the
 * top 10 and links to the full tool page instead of expanding in
 * place (expanding made the card grid jump). Sorting is client-side
 * over the shown rows only.
 */
export function RankingsTable({
  rows,
  metricKind,
  metricLabel,
  href,
  hrefLabel,
}: {
  rows: RankingRow[];
  metricKind: MetricKind;
  metricLabel: string;
  href?: string | undefined;
  hrefLabel?: string | undefined;
}) {
  const visible = useMemo(() => rows.slice(0, 10), [rows]);

  const columns = useMemo(
    () =>
      helper.columns([
        helper.accessor("rank", {
          header: "#",
          cell: (info) => (
            <span className="text-muted-foreground">{info.getValue()}</span>
          ),
        }),
        helper.accessor("name", {
          header: "Item",
          cell: (info) => {
            const row = info.row.original;
            return (
              <ItemLink
                id={row.itemId}
                name={row.name}
                icon={row.icon}
                rarity={row.rarity}
              />
            );
          },
        }),
        helper.accessor("metric", {
          header: metricLabel,
          cell: (info) => (
            <MetricValue metric={info.getValue()} kind={metricKind} />
          ),
        }),
        helper.accessor("buyPrice", {
          header: "Buy order",
          cell: (info) => <Money copper={info.getValue()} />,
        }),
        helper.accessor("sellPrice", {
          header: "Sell list",
          cell: (info) => <Money copper={info.getValue()} />,
        }),
        helper.accessor("supply", {
          header: "Supply",
          cell: (info) => (
            <span className="tabular-nums">
              {info.getValue() === null ? "—" : formatCount(info.getValue()!)}
            </span>
          ),
        }),
        helper.accessor("demand", {
          header: "Demand",
          cell: (info) => {
            const row = info.row.original;
            const thin = liquidity(row.supply, row.demand).thin;
            return (
              <span className="tabular-nums">
                {info.getValue() === null ? "—" : formatCount(info.getValue()!)}
                {thin && (
                  <span
                    className="ml-1 text-xs text-loss"
                    title="Thin market: under 10 on one side"
                  >
                    thin
                  </span>
                )}
              </span>
            );
          },
        }),
      ]),
    [metricKind, metricLabel],
  );

  const table = useTable({ features, columns, data: visible });

  if (rows.length === 0) {
    return (
      <p className="px-4 py-6 text-sm text-muted-foreground">
        Nothing here yet. This fills in once prices are in.
      </p>
    );
  }

  return (
    <div className="min-w-0 max-w-full">
      {/* Fixed layout + explicit widths: the item column absorbs slack
          and truncates; numeric columns keep their width and never wrap
          or collide. min-w keeps columns usable on narrow screens via
          the wrapper's horizontal scroll. */}
      <Table className="min-w-[calc(50vw+30rem)] table-fixed sm:min-w-[44rem]">
        <colgroup>
          <col className="w-10" />
          {/* Pinned rank + item capped at half the phone viewport,
              matching the shared pinned-column cap. */}
          <col className="w-[calc(50vw-2.5rem)] sm:w-auto" />
          <col className="w-28" />
          <col className="w-24" />
          <col className="w-24" />
          <col className="w-20" />
          <col className="w-24" />
        </colgroup>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                return (
                  <TableHead
                    key={header.id}
                    aria-sort={
                      sorted === "asc"
                        ? "ascending"
                        : sorted === "desc"
                          ? "descending"
                          : undefined
                    }
                    className={cn(
                      header.column.id !== "name" && "text-right",
                      // Keep rank + item in view while the price
                      // columns scroll sideways on narrow screens.
                      header.column.id === "rank" &&
                        "sticky left-0 z-30 bg-card bg-clip-padding",
                      header.column.id === "name" &&
                        "sticky left-10 z-30 bg-card bg-clip-padding shadow-[6px_0_6px_-6px_rgba(0,0,0,0.18)]",
                    )}
                  >
                    <button
                      type="button"
                      onClick={header.column.getToggleSortingHandler()}
                      className={cn(
                        "inline-flex min-h-10 items-center gap-1 whitespace-nowrap hover:text-foreground sm:min-h-0",
                        header.column.id !== "name" && "flex-row-reverse",
                      )}
                    >
                      <table.FlexRender header={header} />
                      {sorted === "asc" ? (
                        <ArrowUp className="size-3" aria-hidden />
                      ) : sorted === "desc" ? (
                        <ArrowDown className="size-3" aria-hidden />
                      ) : (
                        <ArrowUpDown
                          className="size-3 opacity-40"
                          aria-hidden
                        />
                      )}
                    </button>
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow key={row.id}>
              {row.getAllCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  className={cn(
                    cell.column.id !== "name" &&
                      "whitespace-nowrap text-right tabular-nums",
                    cell.column.id === "name" &&
                      "sticky left-10 z-10 max-w-0 bg-card bg-clip-padding shadow-[6px_0_6px_-6px_rgba(0,0,0,0.18)]",
                    cell.column.id === "rank" &&
                      "sticky left-0 z-10 bg-card bg-clip-padding",
                  )}
                >
                  <table.FlexRender cell={cell} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {href && (
        <div className="border-t px-4 py-2">
          <Link
            href={href}
            className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline sm:min-h-0"
          >
            {hrefLabel ?? "See all"}
          </Link>
        </div>
      )}
    </div>
  );
}
