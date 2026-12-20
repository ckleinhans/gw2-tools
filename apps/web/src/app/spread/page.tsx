import type { Metadata } from "next";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  CheckboxField,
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
  boolParam,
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
import { listSpread } from "@/server/tools-market";

export const metadata: Metadata = {
  title: "Trading-post spread",
  description:
    "Guild Wars 2 buy-order to relist flip profit and ROI for every " +
    "tradable item, fees included (unofficial).",
};
export const revalidate = 60;

const paramsSchema = z.object({
  q: queryParam,
  profitable: boolParam(true),
  minProfit: optionalIntParam(-1_000_000_000, 1_000_000_000),
  minRoi: optionalNumberParam(-1000, 100_000),
  minQuantity: optionalIntParam(0, 1_000_000_000),
  sort: z
    .enum(["profit", "roi", "name", "buy-price", "sell-price"])
    .catch("profit"),
  page: pageParam,
});

export default async function SpreadPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = paramsSchema.parse(singleParams(await searchParams));
  const offset = (params.page - 1) * PAGE_SIZE;
  const db = getDb();
  const [page, freshness] = await Promise.all([
    safe(
      "spread",
      () =>
        listSpread(db, {
          q: params.q,
          profitableOnly: params.profitable,
          ...(params.minProfit !== undefined
            ? { minProfit: params.minProfit }
            : {}),
          ...(params.minRoi !== undefined
            ? { minRoi: params.minRoi / 100 }
            : {}),
          ...(params.minQuantity !== undefined
            ? { minQuantity: params.minQuantity }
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
        title="Trading-post spread"
        description={
          <>
            Flip economics for every tradable item: place a buy order 1c above
            the highest bid, relist 1c below the lowest listing, and keep what
            remains after the 5% listing and 10% exchange fees. Book quantities
            are depth, not sales velocity — thin books can show spreads nobody
            will fill.
          </>
        }
        freshness={freshness}
      />

      <FilterForm action="/spread" label="Spread filters">
        <FilterField
          label="Search item"
          htmlFor="spread-q"
          className="min-w-48 flex-1"
        >
          <Input
            id="spread-q"
            name="q"
            type="search"
            defaultValue={params.q}
            placeholder="e.g. ectoplasm…"
            maxLength={100}
          />
        </FilterField>
        <FilterField label="Min profit (copper)" htmlFor="spread-min-profit">
          <Input
            id="spread-min-profit"
            name="minProfit"
            type="number"
            defaultValue={params.minProfit ?? ""}
            className="w-32"
          />
        </FilterField>
        <FilterField label="Min ROI %" htmlFor="spread-min-roi">
          <Input
            id="spread-min-roi"
            name="minRoi"
            type="number"
            step="any"
            defaultValue={params.minRoi ?? ""}
            className="w-24"
          />
        </FilterField>
        <FilterField label="Min book qty (both sides)" htmlFor="spread-min-qty">
          <Input
            id="spread-min-qty"
            name="minQuantity"
            type="number"
            min={0}
            defaultValue={params.minQuantity ?? ""}
            className="w-32"
          />
        </FilterField>
        <FilterField label="Sort" htmlFor="spread-sort">
          <select
            id="spread-sort"
            name="sort"
            defaultValue={params.sort}
            className={selectClassName}
          >
            <option value="profit">Profit</option>
            <option value="roi">ROI</option>
            <option value="buy-price">Buy price</option>
            <option value="sell-price">Sell price</option>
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
          title={freshness.status !== "ok" ? "No prices yet" : "No items match"}
        >
          {freshness.status === "unavailable"
            ? "The database is not reachable right now."
            : freshness.status === "empty"
              ? "Spreads appear here after the first price ingestion cycle."
              : "Try lowering the profit, ROI, or quantity filters."}
        </EmptyState>
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border">
            <Table className="min-w-[64rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Buy order</TableHead>
                  <TableHead className="text-right">Buy qty</TableHead>
                  <TableHead className="text-right">Sell list</TableHead>
                  <TableHead className="text-right">Sell qty</TableHead>
                  <TableHead className="text-right">Net proceeds</TableHead>
                  <TableHead className="text-right">Profit</TableHead>
                  <TableHead className="text-right">ROI</TableHead>
                  <TableHead className="text-right">Relists covered</TableHead>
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
                    <TableCell className="text-right">
                      <Money copper={row.buyPrice} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(row.buyQuantity)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.sellPrice} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(row.sellQuantity)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.netProceeds} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.profit} signed />
                    </TableCell>
                    <TableCell className="text-right">
                      <PercentCell value={row.roi} fraction />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(row.relistsAffordable)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            basePath="/spread"
            params={{
              q: params.q || undefined,
              profitable: params.profitable ? undefined : "false",
              minProfit: params.minProfit?.toString(),
              minRoi: params.minRoi?.toString(),
              minQuantity: params.minQuantity?.toString(),
              sort: params.sort === "profit" ? undefined : params.sort,
            }}
            page={params.page}
            total={page.total}
            pageSize={PAGE_SIZE}
            noun="item"
          />
          <NoteCallout title="Reading this table">
            <p>
              Profit assumes both orders fill at the shown prices and the relist
              sells without being undercut. “Relists covered” is how many extra
              5% listing fees the profit can absorb before the flip stops
              paying. There is no sales-velocity data in the schema yet, so
              profit-per-day is not shown rather than guessed from book depth.
            </p>
          </NoteCallout>
        </>
      )}
    </div>
  );
}
