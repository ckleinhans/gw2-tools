import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { CopyButton } from "@/components/copy-button";
import { EmptyState, WikiAttribution } from "@/components/empty-state";
import { FreshnessLine } from "@/components/freshness";
import {
  CurrencyLabel,
  ItemIcon,
  ItemLink,
  rarityClass,
} from "@/components/item-link";
import { Money } from "@/components/money";
import { PriceChart } from "@/components/price-chart";
import { Sparkline } from "@/components/sparkline";
import { Badge } from "@/components/ui/badge";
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
import { nameCellClassName } from "@/components/tool-ui";
import {
  formatAge,
  formatCount,
  itemHref,
  parseItemSegment,
} from "@/lib/format";
import {
  UNAVAILABLE_FRESHNESS,
  type ItemDetail,
  type Recipe,
} from "@/lib/types";
import { getDb } from "@/server/db";
import {
  getForgeRecipes,
  getFreshness,
  getItemDetail,
  getItemRecipes,
  getVendorOffers,
} from "@/server/queries";
import { safe } from "@/server/safe";
import { velocityForItem } from "@/server/velocity";
import { formatRate, formatRatio, liquidity } from "@/lib/liquidity";

// Anonymous page: ISR-cached per item, refreshed on the price cadence.
export const revalidate = 60;

const METHOD_LABELS: Record<string, string> = {
  buy: "Buy order",
  craft: "Craft",
  forge: "Mystic Forge",
  vendor: "Vendor",
  unavailable: "Unavailable",
};

function methodLabel(method: string): string {
  return METHOD_LABELS[method] ?? method;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const itemId = parseItemSegment((await params).id);
  if (itemId === null) return { title: "Item" };
  const item = await safe(
    "item-metadata",
    () => getItemDetail(getDb(), itemId),
    null,
  );
  if (!item) return { title: "Item" };
  return {
    title: item.name,
    description:
      `${item.name}: trading-post prices, cheapest acquisition, craft ` +
      `cost breakdown, recipes, and price history (unofficial GW2 tools).`,
  };
}

function StatCard({
  label,
  children,
  sub,
}: {
  label: string;
  children: React.ReactNode;
  sub?: string | undefined;
}) {
  return (
    <Card>
      <CardContent className="pt-4">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <p className="mt-1 text-lg font-semibold">{children}</p>
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  );
}

function RecipeList({
  recipes,
  showOutput,
}: {
  recipes: Recipe[];
  showOutput: boolean;
}) {
  return (
    <ul className="flex flex-col divide-y">
      {recipes.map((recipe) => (
        <li key={recipe.id} className="py-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {showOutput && (
              <>
                <ItemLink
                  id={recipe.outputItemId}
                  name={recipe.outputName ?? `Item ${recipe.outputItemId}`}
                  icon={recipe.outputIcon}
                  rarity={recipe.outputRarity}
                />
                {recipe.outputCount > 1 && <span>×{recipe.outputCount}</span>}
                <span aria-hidden>←</span>
              </>
            )}
            <span className="font-medium">{recipe.type}</span>
            {recipe.disciplines.length > 0 && (
              <span className="text-muted-foreground">
                {recipe.disciplines.join(", ")}
                {recipe.minRating > 0 ? ` · rating ${recipe.minRating}` : ""}
              </span>
            )}
            {!showOutput && recipe.outputCount > 1 && (
              <span className="text-muted-foreground">
                makes {recipe.outputCount}
              </span>
            )}
          </div>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {recipe.ingredients.map((ingredient, index) => (
              <li key={index} className="flex items-center gap-1.5">
                <span className="tabular-nums">{ingredient.count}×</span>
                {ingredient.itemId !== null ? (
                  <ItemLink
                    id={ingredient.itemId}
                    name={ingredient.itemName ?? `Item ${ingredient.itemId}`}
                    icon={ingredient.itemIcon}
                    rarity={ingredient.itemRarity}
                    iconSize={20}
                  />
                ) : (
                  <CurrencyLabel
                    name={
                      ingredient.currencyName ?? ingredient.currencyId ?? ""
                    }
                    icon={ingredient.currencyIcon}
                  />
                )}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

function BreakdownSection({ item }: { item: ItemDetail }) {
  const computed = item.computed;
  if (!computed) {
    return (
      <EmptyState title="No computed cost yet">
        Craft/acquisition costs appear after the first compute cycle runs over
        ingested prices.
      </EmptyState>
    );
  }
  const breakdown = computed.breakdown;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Cheapest acquisition: {methodLabel(computed.method)}
        </CardTitle>
        <CardDescription>
          Computed {formatAge(computed.computedAt)} from buy-order pricing,
          assuming all recipes and disciplines are available.
          {breakdown?.provisional &&
            " Provisional — inputs were incomplete or stale."}
          {breakdown?.reason && ` ${breakdown.reason}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {breakdown && breakdown.ingredients.length > 0 && (
          <Table className="min-w-[32rem]">
            <TableHeader>
              <TableRow>
                <TableHead>Ingredient</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead>Via</TableHead>
                <TableHead className="text-right">Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {breakdown.ingredients.map((ingredient) => (
                <TableRow key={ingredient.itemId}>
                  <TableCell className={nameCellClassName}>
                    <ItemLink
                      id={ingredient.itemId}
                      name={ingredient.name ?? `Item ${ingredient.itemId}`}
                      icon={ingredient.icon}
                      rarity={ingredient.rarity}
                    />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {ingredient.quantity}
                  </TableCell>
                  <TableCell>
                    {methodLabel(ingredient.method)}
                    {ingredient.vendorName ? ` (${ingredient.vendorName})` : ""}
                  </TableCell>
                  <TableCell className="text-right">
                    <Money copper={ingredient.totalCostCopper} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {breakdown && breakdown.currencyCosts.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
            <span>Plus currency:</span>
            {breakdown.currencyCosts.map((cost, index) => (
              <span key={index} className="inline-flex items-center gap-x-1.5">
                {index > 0 && <span>,</span>}
                <span className="tabular-nums">{cost.amount}</span>
                <CurrencyLabel
                  name={cost.currencyName ?? cost.currencyId}
                  icon={cost.currencyIcon}
                />
              </span>
            ))}
            {breakdown.vendorName && <span>at {breakdown.vendorName}</span>}
          </p>
        )}
        {breakdown && breakdown.alternatives.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">Alternatives</h3>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {breakdown.alternatives.map((alternative, index) => (
                  <TableRow key={index}>
                    <TableCell>
                      {methodLabel(alternative.method)}
                      {alternative.recipeId !== null
                        ? ` (recipe ${alternative.recipeId})`
                        : ""}
                      {alternative.reason ? ` — ${alternative.reason}` : ""}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={alternative.unitCostCopper} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default async function ItemPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const segment = (await params).id;
  const itemId = parseItemSegment(segment);
  if (itemId === null) notFound();

  const db = getDb();
  const [item, freshness] = await Promise.all([
    safe("item-detail", () => getItemDetail(db, itemId), null),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);

  if (!item) {
    // Before ingestion (or with the DB down) this is an empty state,
    // not a 404: the item may exist once the catalog lands.
    if (freshness.status !== "ok") {
      return (
        <div className="flex flex-col gap-4">
          <FreshnessLine freshness={freshness} />
          <EmptyState title="Item data not available yet">
            {freshness.status === "unavailable"
              ? "Can't reach the database right now. Try again in a bit."
              : "No items loaded yet. They show up once the catalog is in."}
          </EmptyState>
        </div>
      );
    }
    notFound();
  }

  const canonical = itemHref(item.id, item.name);
  if (`/items/${segment}` !== canonical) redirect(canonical);

  const [recipes, vendorOffers, forgeRecipes, velocity] = await Promise.all([
    safe("item-recipes", () => getItemRecipes(db, itemId), {
      producing: [],
      usedIn: [],
      usedInTotal: 0,
    }),
    safe("vendor-offers", () => getVendorOffers(db, itemId), []),
    safe("forge-recipes", () => getForgeRecipes(db, itemId), []),
    safe("item-velocity", () => velocityForItem(db, itemId), null),
  ]);
  const liq = liquidity(
    item.price?.sellQuantity ?? null,
    item.price?.buyQuantity ?? null,
  );
  const hasWikiData = vendorOffers.length > 0 || forgeRecipes.length > 0;
  const computed = item.computed;

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
        <Link href="/items" className="hover:underline">
          Items
        </Link>{" "}
        / <span aria-current="page">{item.name}</span>
      </nav>

      <div className="flex flex-wrap items-start gap-4">
        <ItemIcon icon={item.icon} size={64} />
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1
            className={`text-3xl font-bold tracking-tight ${rarityClass(item.rarity)}`}
          >
            {item.name}
          </h1>
          <div className="flex flex-wrap items-center gap-1.5">
            {item.rarity && <Badge variant="secondary">{item.rarity}</Badge>}
            <Badge variant="outline">{item.type}</Badge>
            {item.level > 0 && (
              <Badge variant="outline">Level {item.level}</Badge>
            )}
            <Badge variant="outline">
              {item.tradable ? "Tradable" : "Not tradable"}
            </Badge>
            {item.chatLink && (
              <CopyButton text={item.chatLink} label="chat link" />
            )}
          </div>
          <FreshnessLine freshness={freshness} />
        </div>
        {item.history.length >= 2 && (
          <div className="ml-auto hidden sm:block">
            <Sparkline
              values={item.history.map((point) => point.sellPrice)}
              width={160}
              height={48}
              label={`Sell price trend for ${item.name}`}
            />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard
          label="Sell list"
          sub={
            item.price?.sellQuantity != null
              ? `${formatCount(item.price.sellQuantity)} listed`
              : undefined
          }
        >
          <Money copper={item.price?.sellPrice ?? null} />
        </StatCard>
        <StatCard
          label="Buy order"
          sub={
            item.price?.buyQuantity != null
              ? `${formatCount(item.price.buyQuantity)} orders`
              : undefined
          }
        >
          <Money copper={item.price?.buyPrice ?? null} />
        </StatCard>
        <StatCard label="Vendor value">
          <Money copper={item.vendorValue} />
        </StatCard>
        <StatCard
          label="Cheapest acquisition"
          sub={computed ? methodLabel(computed.method) : undefined}
        >
          <Money
            copper={
              computed?.breakdown?.unitCostCopper ?? computed?.directBuy ?? null
            }
          />
        </StatCard>
        <StatCard label="Cost to craft">
          <Money copper={computed?.costToCraft ?? null} />
        </StatCard>
        <StatCard label="Craft profit" sub="Sell value − craft cost">
          <Money copper={computed?.profit ?? null} signed />
        </StatCard>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            Liquidity{" "}
            <Badge variant={liq.thin ? "warning" : "secondary"}>
              {liq.label}
            </Badge>
          </CardTitle>
          <CardDescription>
            Supply is units listed for sale, demand is units in buy orders. The
            game does not publish completed sales, so units/day is estimated
            from listed-quantity changes over 3 days, not observed sales.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Supply (listed)">
              <span className="tabular-nums">
                {liq.supply === null ? "—" : formatCount(liq.supply)}
              </span>
            </StatCard>
            <StatCard label="Demand (buy orders)">
              <span className="tabular-nums">
                {liq.demand === null ? "—" : formatCount(liq.demand)}
              </span>
            </StatCard>
            <StatCard label="Supply / demand">
              <span className="tabular-nums">{formatRatio(liq.ratio)}</span>
            </StatCard>
            <StatCard label="Est. sold / day">
              <span className="tabular-nums">
                {formatRate(velocity?.soldPerDay ?? null)}
              </span>
            </StatCard>
            <StatCard label="Est. bought / day">
              <span className="tabular-nums">
                {formatRate(velocity?.boughtPerDay ?? null)}
              </span>
            </StatCard>
            <StatCard
              label="Velocity confidence"
              sub={
                velocity
                  ? `${Math.round(velocity.spanHours)}h of snapshots`
                  : "needs more history"
              }
            >
              <span className="capitalize">{velocity?.confidence ?? "—"}</span>
            </StatCard>
          </div>
          {liq.thin && (
            <p className="mt-3 text-sm text-loss">
              Thin market: under 10 units on one side. Profit figures may not be
              realizable at size.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Price history</CardTitle>
          <CardDescription>
            Trading-post buy-order and sell-list prices. Drag to zoom; history
            depth grows as the worker records prices.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PriceChart history={item.history} />
        </CardContent>
      </Card>

      <BreakdownSection item={item} />

      {recipes.producing.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Crafted by</CardTitle>
          </CardHeader>
          <CardContent>
            <RecipeList recipes={recipes.producing} showOutput={false} />
          </CardContent>
        </Card>
      )}

      {recipes.usedIn.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Used in</CardTitle>
            <CardDescription>
              {recipes.usedInTotal.toLocaleString("en-US")} recipe
              {recipes.usedInTotal === 1 ? "" : "s"} consume this item
              {recipes.usedInTotal > recipes.usedIn.length
                ? ` (showing ${recipes.usedIn.length})`
                : ""}
              .
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RecipeList recipes={recipes.usedIn} showOutput />
          </CardContent>
        </Card>
      )}

      {vendorOffers.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Vendor offers</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Vendor</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {vendorOffers.map((offer) => (
                  <TableRow key={offer.id}>
                    <TableCell>{offer.vendorName ?? "Vendor"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <span className="inline-flex items-center gap-1.5">
                        {formatCount(offer.costAmount)}
                        <CurrencyLabel
                          name={offer.currencyName ?? offer.currencyId ?? ""}
                          icon={offer.currencyIcon}
                        />
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {offer.quantity}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {forgeRecipes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Mystic Forge</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y">
              {forgeRecipes.map((recipe) => (
                <li key={recipe.id} className="py-3 text-sm">
                  <span className={`font-medium ${rarityClass(item.rarity)}`}>
                    {item.name}
                    {recipe.outputCount > 1 ? ` ×${recipe.outputCount}` : ""}
                  </span>{" "}
                  <span aria-hidden>←</span>{" "}
                  {recipe.ingredients.map((ingredient, index) => (
                    <span key={index}>
                      {index > 0 && ", "}
                      {ingredient.count}×{" "}
                      {ingredient.itemId !== null ? (
                        <ItemLink
                          id={ingredient.itemId}
                          name={
                            ingredient.itemName ?? `Item ${ingredient.itemId}`
                          }
                          icon={ingredient.itemIcon}
                          rarity={ingredient.itemRarity}
                          iconSize={20}
                          className="inline-flex align-text-bottom"
                        />
                      ) : (
                        <CurrencyLabel
                          name={
                            ingredient.currencyName ??
                            ingredient.currencyId ??
                            ""
                          }
                          icon={ingredient.currencyIcon}
                        />
                      )}
                    </span>
                  ))}
                  {recipe.notes && (
                    <span className="block text-muted-foreground">
                      {recipe.notes}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {hasWikiData && <WikiAttribution />}
    </div>
  );
}
