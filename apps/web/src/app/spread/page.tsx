import type { Metadata } from "next";
import { z } from "zod";

import { ToolEmptyState } from "@/components/empty-state";
import {
  CheckboxField,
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
    "Guild Wars 2 buy-order to sell-list flip profit and ROI for every " +
    "tradable item, fees included (unofficial).",
};
export const revalidate = 60;

const paramsSchema = z.object({
  q: queryParam,
  profitable: boolParam(true),
  minProfit: optionalIntParam(-1_000_000_000, 1_000_000_000),
  minRoi: optionalNumberParam(-1000, 100_000),
  minDemand: optionalIntParam(0, 1_000_000_000),
  minSupply: optionalIntParam(0, 1_000_000_000),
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
          // Defaults 10/10: thin markets (supply of 1 at a 10,000g
          // list, or demand of 1) otherwise top the profit sort.
          // Set either to 0 to see all.
          minDemand: params.minDemand ?? 10,
          minSupply: params.minSupply ?? 10,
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
            Buy order to sell list, profit after 15% fees. Check supply and
            demand: thin markets may never fill.
          </>
        }
        freshness={freshness}
      />

      <FilterForm action="/spread" label="Spread filters">
        <TextField
          label="Search item"
          id="spread-q"
          className="min-w-48 flex-1"
          type="search"
          name="q"
          defaultValue={params.q}
          placeholder="e.g. ectoplasm…"
          maxLength={100}
        />
        <NumberField
          label="Min profit (copper)"
          id="spread-min-profit"
          name="minProfit"
          defaultValue={params.minProfit ?? ""}
          inputClassName="w-32"
        />
        <NumberField
          label="Min ROI %"
          id="spread-min-roi"
          name="minRoi"
          defaultValue={params.minRoi ?? ""}
          step="any"
          inputClassName="w-24"
        />
        <NumberField
          label="Min demand"
          id="spread-min-demand"
          name="minDemand"
          defaultValue={params.minDemand ?? 10}
          min={0}
          inputClassName="w-32"
        />
        <NumberField
          label="Min supply"
          id="spread-min-supply"
          name="minSupply"
          defaultValue={params.minSupply ?? 10}
          min={0}
          inputClassName="w-32"
        />
        <SelectField
          label="Sort"
          id="spread-sort"
          name="sort"
          defaultValue={params.sort}
          options={[
            { value: "profit", label: "Profit" },
            { value: "roi", label: "ROI" },
            { value: "buy-price", label: "Buy price" },
            { value: "sell-price", label: "Sell price" },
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
          noDataTitle="No prices yet"
          noDataMessage="No tradable item has both demand and supply yet, so there are no spreads to show. Rows appear once trading-post prices are recorded."
          noMatchTitle="No items match"
          noMatchMessage={
            params.profitable
              ? "Nothing is profitable under these filters right now. Uncheck \u201cProfitable only\u201d to see every spread, or lower the profit, ROI, supply, or demand filters."
              : "Try lowering the profit, ROI, supply, or demand filters, or clear the search."
          }
        />
      ) : (
        <>
          <DataTable
            className="min-w-[64rem]"
            pagination={{
              mode: "server",
              basePath: "/spread",
              params: {
                q: params.q || undefined,
                profitable: params.profitable ? undefined : "false",
                minProfit: params.minProfit?.toString(),
                minRoi: params.minRoi?.toString(),
                minDemand:
                  params.minDemand === undefined || params.minDemand === 10
                    ? undefined
                    : params.minDemand.toString(),
                minSupply:
                  params.minSupply === undefined || params.minSupply === 10
                    ? undefined
                    : params.minSupply.toString(),
                sort: params.sort === "profit" ? undefined : params.sort,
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
                <TableHead className="text-right">Buy order</TableHead>
                <TableHead className="text-right">Demand</TableHead>
                <TableHead className="text-right">Sell list</TableHead>
                <TableHead className="text-right">Supply</TableHead>
                <TableHead className="text-right">Net proceeds</TableHead>
                <TableHead className="text-right">Profit</TableHead>
                <TableHead className="text-right">ROI</TableHead>
                <TableHead className="text-right">Relists covered</TableHead>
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
                    <ProfitMoney copper={row.profit} />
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
          </DataTable>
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
