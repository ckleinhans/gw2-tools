import type { Metadata } from "next";
import { z } from "zod";

import { ToolEmptyState } from "@/components/empty-state";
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
      { rows: [], total: 0, limit: PAGE_SIZE, offset, datasetEmpty: true },
    ),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <ToolHeader
        title="Trading-post spread"
        description={
          <>
            Flipping, in one table. The spread is the gap between the highest
            buy order and the lowest sell listing. Buy at the first, relist at
            the second, pay 15% in fees, and the profit column is what is left.
            ROI is that profit compared to what you tied up. Watch the
            quantities: a fat spread on an item nobody trades is not free money,
            it is a buy order that never fills.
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
        <ToolEmptyState
          freshnessStatus={freshness.status}
          datasetEmpty={page.datasetEmpty}
          noDataTitle="No prices yet"
          noDataMessage="No tradable item has both a buy order and a sell listing yet, so there are no spreads to show. Rows appear once trading-post prices are recorded."
          noMatchTitle="No items match"
          noMatchMessage={
            params.profitable
              ? "Nothing is profitable under these filters right now. Uncheck \u201cProfitable only\u201d to see every spread, or lower the profit, ROI, or quantity filters."
              : "Try lowering the profit, ROI, or quantity filters, or clear the search."
          }
        />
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
                    <TableCell className={nameCellClassName}>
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
              Profit assumes your buy order fills and your relist sells before
              someone undercuts you. It does not always go that way.
              &ldquo;Relists covered&rdquo; is how many times you can relist
              (paying the 5% fee each time) before the flip stops making money.
              There is no data on how fast items actually sell, so there is no
              profit-per-day column. Anyone showing you one is guessing.
            </p>
          </NoteCallout>
        </>
      )}
    </div>
  );
}
