import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import { FreshnessLine } from "@/components/freshness";
import { SearchResults } from "@/components/search-results";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { getDb } from "@/server/db";
import { getFreshness, searchItems } from "@/server/queries";
import { safe } from "@/server/safe";

export const metadata: Metadata = {
  title: "Item search",
  description:
    "Search Guild Wars 2 items by name with live trading-post prices " +
    "(unofficial fan tools).",
};

const PAGE_SIZE = 50;

const paramsSchema = z.object({
  q: z.string().trim().max(100).default(""),
  sort: z
    .enum(["relevance", "name", "sell-price", "buy-price"])
    .catch("relevance"),
  tradable: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .catch(false),
  page: z.coerce.number().int().min(1).max(200).catch(1),
});

function pageHref(params: z.infer<typeof paramsSchema>, page: number): string {
  const search = new URLSearchParams();
  if (params.q) search.set("q", params.q);
  if (params.sort !== "relevance") search.set("sort", params.sort);
  if (params.tradable) search.set("tradable", "true");
  if (page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `/items?${query}` : "/items";
}

export default async function ItemsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const single = Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [
      key,
      Array.isArray(value) ? value[0] : value,
    ]),
  );
  const params = paramsSchema.parse(single);
  const offset = (params.page - 1) * PAGE_SIZE;

  const db = getDb();
  const [page, freshness] = await Promise.all([
    safe(
      "item-search",
      () =>
        searchItems(db, {
          q: params.q,
          limit: PAGE_SIZE,
          offset,
          sort: params.sort,
          tradableOnly: params.tradable,
        }),
      { results: [], total: 0, limit: PAGE_SIZE, offset },
    ),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);
  const totalPages = Math.max(1, Math.ceil(page.total / PAGE_SIZE));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">Items</h1>
        <p className="w-full text-muted-foreground">
          Look up any item in the game. Click through for its price history,
          what it costs to craft, and whether crafting or buying is cheaper. Buy
          order is what buyers are offering; sell listing is the cheapest one
          for sale right now. Priced tradable items come first; account-bound
          items have no trading-post price and sit at the end unless you search
          for them by name.
        </p>
        <FreshnessLine freshness={freshness} />
      </div>

      <form
        method="get"
        action="/items"
        role="search"
        className="flex flex-wrap items-end gap-2"
      >
        <div className="min-w-56 flex-1">
          <label htmlFor="item-q" className="mb-1 block text-sm font-medium">
            Search by name
          </label>
          <Input
            id="item-q"
            name="q"
            type="search"
            defaultValue={params.q}
            placeholder="e.g. iron ingot, ectoplasm, dawn…"
            maxLength={100}
          />
        </div>
        <div>
          <label htmlFor="item-sort" className="mb-1 block text-sm font-medium">
            Sort
          </label>
          <select
            id="item-sort"
            name="sort"
            defaultValue={params.sort}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="relevance">Relevance</option>
            <option value="name">Name</option>
            <option value="sell-price">Sell price</option>
            <option value="buy-price">Buy price</option>
          </select>
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="tradable"
            value="true"
            defaultChecked={params.tradable}
            className="size-4 accent-primary"
          />
          Tradable only
        </label>
        <Button type="submit">Search</Button>
      </form>

      {page.total === 0 ? (
        <EmptyState
          title={
            freshness.status !== "ok"
              ? "No items yet"
              : params.q
                ? `No items match “${params.q}”`
                : "No items found"
          }
        >
          {freshness.status === "unavailable"
            ? "Can't reach the database right now. Try again in a bit."
            : freshness.status === "empty"
              ? "No items loaded yet. They show up once the item catalog is imported; prices follow once trading-post prices are recorded."
              : params.tradable
                ? "Nothing tradable matched. The item may exist but be account-bound: uncheck \u201cTradable only\u201d, try fewer words, or check the spelling."
                : "Nothing matched. Try fewer words, or check the spelling."}
        </EmptyState>
      ) : (
        <>
          <p className="text-sm text-muted-foreground" role="status">
            {page.total.toLocaleString("en-US")} item
            {page.total === 1 ? "" : "s"}
            {params.q ? ` matching “${params.q}”` : ""} · page {params.page} of{" "}
            {totalPages.toLocaleString("en-US")}
          </p>
          <SearchResults results={page.results} />
          {totalPages > 1 && (
            <nav
              aria-label="Search result pages"
              className="flex items-center justify-between"
            >
              {params.page > 1 ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={pageHref(params, params.page - 1)}>
                    ← Previous
                  </Link>
                </Button>
              ) : (
                <span />
              )}
              {params.page < totalPages ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={pageHref(params, params.page + 1)}>Next →</Link>
                </Button>
              ) : (
                <span />
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
