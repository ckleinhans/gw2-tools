import type { Metadata } from "next";
import { z } from "zod";

import { EmptyState } from "@/components/empty-state";
import {
  CheckboxField,
  FilterForm,
  SelectField,
  TextField,
} from "@/components/filter-form";
import { FreshnessLine } from "@/components/freshness";
import { SearchResults } from "@/components/search-results";
import { TablePagination } from "@/components/ui/table";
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
          Search any item for price history and craft-versus-buy cost. Buy order
          is the top bid; sell list is the cheapest ask.
        </p>
        <FreshnessLine freshness={freshness} />
      </div>

      <FilterForm action="/items" submitLabel="Search">
        <TextField
          label="Search by name"
          id="item-q"
          className="min-w-56 flex-1"
          type="search"
          name="q"
          defaultValue={params.q}
          placeholder="e.g. iron ingot, ectoplasm, dawn…"
          maxLength={100}
        />
        <SelectField
          label="Sort"
          id="item-sort"
          name="sort"
          defaultValue={params.sort}
          options={[
            { value: "relevance", label: "Relevance" },
            { value: "name", label: "Name" },
            { value: "sell-price", label: "Sell price" },
            { value: "buy-price", label: "Buy price" },
          ]}
        />
        <CheckboxField
          name="tradable"
          label="Tradable only"
          defaultChecked={params.tradable}
          hiddenValue={false}
        />
      </FilterForm>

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
          <TablePagination
            config={{
              mode: "server",
              basePath: "/items",
              params: {
                q: params.q || undefined,
                sort: params.sort === "relevance" ? undefined : params.sort,
                tradable: params.tradable ? "true" : undefined,
              },
              page: params.page,
              total: page.total,
              pageSize: PAGE_SIZE,
              noun: "item",
              ariaLabel: "Search result pages",
              // Status line sits above the results on this page.
              status: false,
            }}
          />
        </>
      )}
    </div>
  );
}
