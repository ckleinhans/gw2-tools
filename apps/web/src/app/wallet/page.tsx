import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState, WikiAttribution } from "@/components/empty-state";
import { CurrencyLabel, ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  NoteCallout,
  SectionHeading,
  ToolHeader,
  stickyFirstCellClassName,
  stickyFirstHeadClassName,
} from "@/components/tool-ui";
import {
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount } from "@/lib/format";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import {
  EMPTY_CURRENCIES,
  getCurrencies,
  type CurrencyConversionRow,
  type CurrencyRouteStep,
} from "@/server/currencies";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";

export const metadata: Metadata = {
  title: "Wallet",
  description:
    "What each Guild Wars 2 account currency is worth in gold, and the " +
    "best conversion route that gets it there (unofficial).",
};
export const revalidate = 60;

function formatAmount(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function copperPerUnit(value: number | null) {
  if (value === null) {
    return <span className="text-muted-foreground">unpriced</span>;
  }
  if (value < 1) {
    return <span className="tabular-nums">{value.toFixed(4)}c</span>;
  }
  return <Money copper={Math.round(value)} />;
}

function StepEndpoint({
  label,
  itemId,
  icon,
  rarity,
  currencyIcon,
}: {
  label: string;
  itemId: number | null;
  icon: string | null;
  rarity?: string | null | undefined;
  currencyIcon?: string | null | undefined;
}) {
  if (itemId !== null) {
    return (
      <ItemLink
        id={itemId}
        name={label}
        icon={icon}
        rarity={rarity}
        iconSize={18}
      />
    );
  }
  return <CurrencyLabel name={label} icon={currencyIcon} />;
}

function RouteSteps({ steps }: { steps: CurrencyRouteStep[] }) {
  if (steps.length === 0) {
    return (
      <span className="text-muted-foreground">
        No conversion route prices it yet
      </span>
    );
  }
  return (
    <ol className="flex flex-col gap-1">
      {steps.map((step, index) => (
        <li
          key={index}
          className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5"
        >
          <span className="tabular-nums text-muted-foreground">
            {formatAmount(step.inputAmount)}
          </span>
          <StepEndpoint
            label={step.fromLabel}
            itemId={step.fromItemId}
            icon={step.fromItemIcon}
            rarity={step.fromItemRarity}
            currencyIcon={step.fromCurrencyIcon}
          />
          <span aria-hidden className="text-muted-foreground">
            →
          </span>
          {step.toLabel === "Gold" ? (
            <Money copper={Math.round(step.outputAmount)} />
          ) : (
            <>
              <span className="tabular-nums text-muted-foreground">
                {formatAmount(step.outputAmount)}
              </span>
              <StepEndpoint
                label={step.toLabel}
                itemId={step.toItemId}
                icon={step.toItemIcon}
                rarity={step.toItemRarity}
                currencyIcon={step.toCurrencyIcon}
              />
            </>
          )}
          <span className="text-muted-foreground">({step.label})</span>
        </li>
      ))}
    </ol>
  );
}

function capCell(row: CurrencyConversionRow) {
  if (row.limitingCap) {
    return (
      <span className="tabular-nums">
        {formatAmount(row.limitingCap.maxStartUnits)}
        {row.limitingCap.period ? ` / ${row.limitingCap.period}` : ""}
      </span>
    );
  }
  if (row.hasKnownCap) return <span>Capped; see route</span>;
  return <span className="text-muted-foreground">Not in our data</span>;
}

export default async function CurrenciesPage() {
  const db = getDb();
  const [data, freshness] = await Promise.all([
    safe("currencies", () => getCurrencies(db), EMPTY_CURRENCIES),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);
  const totalRoutes =
    data.edgeCounts.vendor +
    data.edgeCounts.exchange +
    data.edgeCounts.tradingPost +
    data.edgeCounts.merchant;

  return (
    <div className="flex flex-col gap-6">
      <ToolHeader
        title="Wallet"
        description={
          <>
            Every wallet currency, priced by its best known route to gold where
            one exists.
          </>
        }
        freshness={freshness}
      />

      <section
        aria-labelledby="currency-routes-heading"
        className="flex flex-col gap-3"
      >
        <SectionHeading id="currency-routes-heading">
          Best conversion route per currency
        </SectionHeading>
        {data.currencies.length === 0 ? (
          <EmptyState title="No currencies yet">
            {freshness.status === "unavailable"
              ? "Can't reach the database right now. Try again in a bit."
              : "Currencies show up once the catalog is in and prices are crunched."}
          </EmptyState>
        ) : (
          <>
            <p className="text-sm text-muted-foreground" role="status">
              {formatCount(data.pricedCount)} of{" "}
              {formatCount(data.currencies.length)} currencies priced
              {data.unpricedNames.length > 0 &&
                ` (${formatCount(data.unpricedNames.length)} unpriced, listed below)`}
              , from {formatCount(totalRoutes)} conversion routes (
              {formatCount(data.edgeCounts.vendor)} vendor,{" "}
              {formatCount(data.edgeCounts.exchange)} exchange,{" "}
              {formatCount(data.edgeCounts.tradingPost)} Trading Post,{" "}
              {formatCount(data.edgeCounts.merchant)} merchant).
            </p>
            <TableCard>
              <Table className="min-w-[52rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead className={stickyFirstHeadClassName}>
                      Currency
                    </TableHead>
                    <TableHead className="text-right">Value / unit</TableHead>
                    <TableHead className="text-right">Value / 1,000</TableHead>
                    <TableHead>Best route to gold</TableHead>
                    <TableHead>Limit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.currencies.map((row) => (
                    <TableRow key={row.currencyId}>
                      <TableCell
                        className={`font-medium ${stickyFirstCellClassName}`}
                      >
                        <CurrencyLabel
                          name={row.name}
                          icon={row.icon}
                          iconSize={24}
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        {copperPerUnit(row.copperPerUnit)}
                      </TableCell>
                      <TableCell className="text-right">
                        {row.copperPerUnit === null ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <Money
                            copper={Math.round(row.copperPerUnit * 1000)}
                          />
                        )}
                      </TableCell>
                      <TableCell>
                        <RouteSteps steps={row.steps} />
                      </TableCell>
                      <TableCell>{capCell(row)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          </>
        )}
        {data.hasWikiRoutes && <WikiAttribution />}
      </section>

      <section
        aria-labelledby="opportunity-cost-heading"
        className="flex flex-col gap-3"
      >
        <SectionHeading id="opportunity-cost-heading">
          Why a currency has a gold value at all
        </SectionHeading>
        <div className="flex max-w-3xl flex-col gap-2 text-muted-foreground">
          <p>
            Spending a currency is never quite free. If 500 karma can become an
            item that sells for about 4 silver, then a recipe that eats 500
            karma is quietly costing you that silver, whether or not gold ever
            changes hands. That forgone gold is the currency&apos;s{" "}
            <em>opportunity cost</em>, and it is the number above: what one unit
            could become through its best known route.
          </p>
          <p>
            That is also how the crafting math on this site treats currency
            ingredients. A recipe needing laurels is charged the laurels&apos;
            conversion value, so &quot;free&quot; account currency does not make
            a craft look cheaper than it really is. If you would never actually
            convert a currency — you are saving it for a specific skin, say —
            its value to you may be higher, and that is fine; the table is the
            market floor, not a command.
          </p>
        </div>
      </section>

      <NoteCallout title="Read the value with care">
        <p>
          Trading Post steps are already net of the 5% listing and 10% exchange
          fees, at a price undercutting the current lowest listing by 1c. Prices
          move, and a listing still has to sell, so treat the value as a good
          estimate rather than a promise.
        </p>
        <p>
          Daily and weekly caps are not in our data yet, which is why the Limit
          column says so instead of guessing. Some of these routes only work a
          handful of times a day in game, so a big stockpile may take weeks to
          convert at the headline rate — or never fully convert at it.
        </p>
        {data.skippedExchangeRecipes > 0 && (
          <p>
            {formatCount(data.skippedExchangeRecipes)} exchange{" "}
            {data.skippedExchangeRecipes === 1
              ? "recipe needs"
              : "recipes need"}{" "}
            several inputs at once and cannot be shown as a single route, so
            they are left out here; a currency priced only through one of those
            will read as unpriced.
          </p>
        )}
        {data.unpricedNames.length > 0 && (
          <p>
            Unpriced does not mean worthless: no vendor or exchange route we
            know turns {data.unpricedNames.join(", ")} into gold yet, so we
            would rather say so than invent a number.
          </p>
        )}
        <p>
          Looking for the gem exchange itself, with a converter? That lives on
          the{" "}
          <Link
            href="/exchange"
            className="underline underline-offset-2 hover:text-foreground"
          >
            currency exchange page
          </Link>
          .
        </p>
      </NoteCallout>
    </div>
  );
}
