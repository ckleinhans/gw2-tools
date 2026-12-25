import type { Metadata } from "next";

import { EmptyState, WikiAttribution } from "@/components/empty-state";
import { GemConverter } from "@/components/gem-converter";
import { CurrencyLabel, ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  NoteCallout,
  PercentCell,
  ToolHeader,
  nameCellClassName,
  stickyFirstCellClassName,
  stickyFirstHeadClassName,
} from "@/components/tool-ui";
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
import { formatAge, formatCount, formatDateTime } from "@/lib/format";
import type { ExchangeData, ExchangeRecipeAmount } from "@/lib/tool-types";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";
import { getExchange } from "@/server/tools-ev";

export const metadata: Metadata = {
  title: "Currency exchange",
  description:
    "Guild Wars 2 currency opportunity costs, best conversion routes, " +
    "and the gem exchange (unofficial).",
};
export const revalidate = 60;

const EMPTY_EXCHANGE: ExchangeData = {
  quotes: [],
  spreadFraction: null,
  currencies: [],
  unpricedCurrencies: [],
  vendorRoutes: [],
  exchangeRecipes: [],
  exchangeRecipesEmpty: true,
};

function copperPerUnit(value: number | null) {
  if (value === null)
    return <span className="text-muted-foreground">unpriced</span>;
  if (value < 1) {
    return <span className="tabular-nums">{value.toFixed(4)}c</span>;
  }
  return <Money copper={Math.round(value)} />;
}

function AmountList({ amounts }: { amounts: ExchangeRecipeAmount[] }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {amounts.map((amount, index) => (
        <li key={index} className="flex min-w-0 items-center gap-1.5">
          <span className="tabular-nums text-muted-foreground">
            {formatCount(amount.count)}×
          </span>
          {amount.itemId != null ? (
            <ItemLink
              id={amount.itemId}
              name={amount.label}
              icon={amount.itemIcon}
              rarity={amount.itemRarity}
              iconSize={18}
            />
          ) : (
            <CurrencyLabel name={amount.label} icon={amount.currencyIcon} />
          )}
        </li>
      ))}
    </ul>
  );
}

export default async function ExchangePage() {
  const db = getDb();
  const [data, freshness] = await Promise.all([
    safe("exchange", () => getExchange(db), EMPTY_EXCHANGE),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);
  const hasCurrencies = data.currencies.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <ToolHeader
        title="Currency exchange"
        description={
          <>
            Account currencies priced by their best gold conversion. Daily caps
            are ignored, so big stockpiles may be overstated.
          </>
        }
        freshness={freshness}
      />

      <Card>
        <CardHeader>
          <CardTitle>Gem exchange</CardTitle>
          <CardDescription>
            Latest recorded quotes in both directions.
            {data.spreadFraction !== null && (
              <>
                {" "}
                Round-trip spread:{" "}
                <PercentCell value={data.spreadFraction} fraction /> kept by the
                exchange.
              </>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <GemConverter quotes={data.quotes} />
          {data.quotes.length > 0 && (
            <ul className="text-sm text-muted-foreground">
              {data.quotes.map((quote) => (
                <li key={quote.pair}>
                  {quote.pair === "gems_to_gold"
                    ? "Selling gems"
                    : "Buying gems"}
                  : {quote.coinsPerGem.toFixed(2)}c per gem, quoted{" "}
                  <time
                    dateTime={quote.recordedAt}
                    title={formatDateTime(quote.recordedAt)}
                  >
                    {formatAge(quote.recordedAt)}
                  </time>
                  .
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <section
        aria-labelledby="currency-values-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="currency-values-heading" className="text-xl font-semibold">
          Currency values
        </h2>
        {!hasCurrencies ? (
          <EmptyState title="No currency values yet">
            {freshness.status === "unavailable"
              ? "Can't reach the database right now. Try again in a bit."
              : "Currency values show up once trading-post prices are in and the compute cycle has valued each currency through its best conversion route. Until then there is nothing to convert with, which is a data gap, not a filter."}
          </EmptyState>
        ) : (
          <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className={stickyFirstHeadClassName}>
                    Currency
                  </TableHead>
                  <TableHead className="text-right">Value / unit</TableHead>
                  <TableHead className="text-right">Value / 1,000</TableHead>
                  <TableHead>Best route</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.currencies.map((row) => (
                  <TableRow key={row.currencyId}>
                    <TableCell
                      className={`font-medium ${stickyFirstCellClassName}`}
                    >
                      <CurrencyLabel name={row.name} icon={row.icon} />
                    </TableCell>
                    <TableCell className="text-right">
                      {copperPerUnit(row.copperPerUnit)}
                    </TableCell>
                    <TableCell className="text-right">
                      {row.copperPerUnit === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <Money copper={Math.round(row.copperPerUnit * 1000)} />
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.via ?? "No conversion route prices it"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {data.unpricedCurrencies.length > 0 && (
          <NoteCallout title="Unpriced currencies">
            <p>
              No route currently prices: {data.unpricedCurrencies.join(", ")}.
              Recipes and vendor offers needing them are treated as infeasible
              by the solver rather than costed at zero.
            </p>
          </NoteCallout>
        )}
      </section>

      <section
        aria-labelledby="vendor-routes-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="vendor-routes-heading" className="text-xl font-semibold">
          Best vendor conversion routes
        </h2>
        {data.vendorRoutes.length === 0 ? (
          <EmptyState title="No vendor routes yet">
            {freshness.status === "unavailable"
              ? "Can't reach the database right now. Try again in a bit."
              : "No vendor conversion can be valued yet. Routes appear once vendor offers are imported and the items they give have trading-post prices."}
          </EmptyState>
        ) : (
          <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
            <Table className="min-w-[44rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className={stickyFirstHeadClassName}>
                    Currency
                  </TableHead>
                  <TableHead>Vendor</TableHead>
                  <TableHead>Receive</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                  <TableHead className="text-right">Value / currency</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.vendorRoutes.map((row, index) => (
                  <TableRow key={`${row.currencyId}-${row.itemId}-${index}`}>
                    <TableCell className={stickyFirstCellClassName}>
                      <CurrencyLabel
                        name={row.currencyName ?? row.currencyId}
                        icon={row.currencyIcon}
                      />
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.vendorName ?? "—"}
                    </TableCell>
                    <TableCell className={nameCellClassName}>
                      <ItemLink
                        id={row.itemId}
                        name={row.itemName}
                        icon={row.itemIcon}
                        rarity={row.itemRarity}
                      />
                      {row.quantity > 1 && (
                        <span className="text-muted-foreground">
                          {" "}
                          ×{row.quantity}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(row.costAmount)}
                    </TableCell>
                    <TableCell className="text-right">
                      {copperPerUnit(row.copperPerUnit)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <WikiAttribution />
      </section>

      <section
        aria-labelledby="exchange-recipes-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="exchange-recipes-heading" className="text-xl font-semibold">
          Exchange recipes
        </h2>
        {data.exchangeRecipesEmpty ? (
          <NoteCallout title="Some conversions are missing">
            <p>
              Curated currency-exchange recipes (laurel, fractal, and similar
              conversions beyond vendor offers) have no ingestion yet, so
              currency values above come from vendor routes and the gem quote
              only. When exchange recipes are imported they will list here and
              feed the same valuation.
            </p>
          </NoteCallout>
        ) : data.exchangeRecipes.length === 0 ? (
          <EmptyState title="No readable exchange recipes">
            Exchange recipe rows exist but none parsed into the canonical
            input/output shape.
          </EmptyState>
        ) : (
          <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Recipe</TableHead>
                  <TableHead>Inputs</TableHead>
                  <TableHead>Outputs</TableHead>
                  <TableHead>Source</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.exchangeRecipes.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell>
                      <AmountList amounts={row.inputs} />
                    </TableCell>
                    <TableCell>
                      <AmountList amounts={row.outputs} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.source}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}
