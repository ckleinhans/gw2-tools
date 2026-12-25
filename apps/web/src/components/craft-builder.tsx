"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { EmptyState } from "@/components/empty-state";
import { FreshnessLine } from "@/components/freshness";
import { CurrencyLabel, ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  NoteCallout,
  selectClassName,
  nameCellClassName,
} from "@/components/tool-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { decodeCraftList, encodeCraftList } from "@/lib/craft-share";
import { useCraftStore, type CraftPriceMode } from "@/lib/craft-store";
import { formatCount, formatMoney } from "@/lib/format";
import type { CraftResult } from "@/lib/tool-types";
import type { Freshness, ItemSummary } from "@/lib/types";

/**
 * Craft list builder: search-to-add, quantities, persisted list
 * (Zustand + localStorage), shareable ?list= URL, and a shopping
 * list solved server-side over a bounded catalog closure
 * (POST /api/craft; see server/tools-craft.ts for why not client).
 */

interface CraftResponse {
  result: CraftResult;
  freshness: Freshness;
}

async function fetchSearch(q: string, signal: AbortSignal) {
  const response = await fetch(
    `/api/search?q=${encodeURIComponent(q)}&limit=8`,
    { signal },
  );
  if (!response.ok) throw new Error(`search failed: ${response.status}`);
  return (await response.json()) as { results: ItemSummary[]; total: number };
}

function CopyTextButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? "Copied" : label}
    </Button>
  );
}

export function CraftBuilder({
  initialList,
}: {
  /** Raw ?list= param from a shared link, if present. */
  initialList?: string | undefined;
}) {
  const entries = useCraftStore((state) => state.entries);
  const priceMode = useCraftStore((state) => state.priceMode);
  const add = useCraftStore((state) => state.add);
  const remove = useCraftStore((state) => state.remove);
  const setQuantity = useCraftStore((state) => state.setQuantity);
  const setEntries = useCraftStore((state) => state.setEntries);
  const setPriceMode = useCraftStore((state) => state.setPriceMode);
  const clear = useCraftStore((state) => state.clear);

  // Persisted store rehydrates client-side; render the list only
  // after mount to avoid hydration mismatch.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [result, setResult] = useState<CraftResponse | null>(null);
  // Account session (Component 9): null = unknown yet. The toggle
  // defaults on; solving applies account data only when connected.
  const [accountConnected, setAccountConnected] = useState<boolean | null>(
    null,
  );
  const [useAccount, setUseAccount] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [solving, setSolving] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const sharedLoaded = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);

  const searchQuery = useQuery({
    queryKey: ["craft-item-search", debounced],
    queryFn: ({ signal }) => fetchSearch(debounced, signal),
    enabled: debounced.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/account/session");
        if (!response.ok || cancelled) return;
        const body = (await response.json()) as {
          status: { connected: boolean };
        };
        if (!cancelled) setAccountConnected(body.status.connected);
      } catch {
        if (!cancelled) setAccountConnected(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const solve = useCallback(
    async (
      targets: { itemId: number; quantity: number }[],
      mode: CraftPriceMode,
      withAccount: boolean = false,
    ) => {
      if (targets.length === 0) {
        setResult(null);
        return;
      }
      setSolving(true);
      setError(null);
      try {
        const response = await fetch("/api/craft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: targets,
            priceMode: mode,
            useAccount: withAccount,
          }),
        });
        if (!response.ok) {
          if (response.status === 401) {
            setAccountConnected(false);
            throw new Error(
              "Your account session expired. Reconnect on the Account page, or solve without it.",
            );
          }
          throw new Error(
            response.status === 503
              ? "Data is unavailable right now. Try again in a bit."
              : `Solving failed (${response.status}).`,
          );
        }
        setResult((await response.json()) as CraftResponse);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Solving failed.");
      } finally {
        setSolving(false);
      }
    },
    [],
  );

  // Shared link: hydrate entries from ?list= (names via batch API),
  // replacing the persisted list, then solve immediately.
  useEffect(() => {
    if (!mounted || sharedLoaded.current || !initialList) return;
    sharedLoaded.current = true;
    const targets = decodeCraftList(initialList);
    if (targets.length === 0) return;
    void (async () => {
      try {
        const ids = targets.map((target) => target.itemId).join(",");
        const response = await fetch(`/api/items/batch?ids=${ids}`);
        const summaries = response.ok
          ? ((await response.json()) as { items: ItemSummary[] }).items
          : [];
        const byId = new Map(summaries.map((item) => [item.id, item]));
        setEntries(
          targets.map((target) => {
            const item = byId.get(target.itemId);
            return {
              itemId: target.itemId,
              name: item?.name ?? `Item ${target.itemId}`,
              icon: item?.icon ?? null,
              rarity: item?.rarity ?? null,
              quantity: target.quantity,
            };
          }),
        );
      } catch {
        setEntries(
          targets.map((target) => ({
            itemId: target.itemId,
            name: `Item ${target.itemId}`,
            icon: null,
            rarity: null,
            quantity: target.quantity,
          })),
        );
      }
      await solve(targets, useCraftStore.getState().priceMode);
    })();
  }, [mounted, initialList, setEntries, solve]);

  if (!mounted) {
    return (
      <p className="text-sm text-muted-foreground">Loading your craft list…</p>
    );
  }

  const shareLink = () => {
    const encoded = encodeCraftList(entries);
    const url = `${window.location.origin}/craft?list=${encoded}`;
    setShareUrl(url);
    window.history.replaceState(null, "", `/craft?list=${encoded}`);
  };

  const shoppingText = result
    ? result.result.shoppingList
        .map(
          (entry) =>
            `${entry.quantity}x ${entry.name ?? `Item ${entry.itemId}`} — ${formatMoney(entry.totalCost)}`,
        )
        .join("\n")
    : "";

  return (
    <div className="flex flex-col gap-5">
      <section
        aria-labelledby="craft-add-heading"
        className="flex flex-col gap-2"
      >
        <h2 id="craft-add-heading" className="text-lg font-semibold">
          Add items
        </h2>
        <div className="max-w-md">
          <label
            htmlFor="craft-search"
            className="mb-1 block text-sm font-medium"
          >
            Search by name
          </label>
          <Input
            id="craft-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="e.g. iron ingot, berserker's…"
            maxLength={100}
            autoComplete="off"
          />
        </div>
        {debounced.length >= 2 && (
          <div className="max-w-md overflow-hidden rounded-md border">
            {searchQuery.isPending ? (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                Searching…
              </p>
            ) : searchQuery.isError ? (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                Search unavailable right now.
              </p>
            ) : searchQuery.data.results.length === 0 ? (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                No items match “{debounced}”.
              </p>
            ) : (
              <ul>
                {searchQuery.data.results.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center gap-2 border-b px-3 py-2 last:border-0"
                  >
                    <span className="min-w-0 flex-1">
                      <ItemLink
                        id={item.id}
                        name={item.name}
                        icon={item.icon}
                        rarity={item.rarity}
                      />
                    </span>
                    <Money copper={item.sellPrice} className="text-xs" />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        add({
                          itemId: item.id,
                          name: item.name,
                          icon: item.icon,
                          rarity: item.rarity,
                        })
                      }
                    >
                      Add
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section
        aria-labelledby="craft-list-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="craft-list-heading" className="text-lg font-semibold">
          Your list
        </h2>
        {entries.length === 0 ? (
          <EmptyState title="Your craft list is empty">
            Search above and add what you want to make. Your list is saved in
            this browser, and you can share it as a link.
          </EmptyState>
        ) : (
          <>
            <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                    <TableHead className="text-right">Remove</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entries.map((entry) => (
                    <TableRow key={entry.itemId}>
                      <TableCell className={nameCellClassName}>
                        <ItemLink
                          id={entry.itemId}
                          name={entry.name}
                          icon={entry.icon}
                          rarity={entry.rarity}
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <Input
                          type="number"
                          min={1}
                          max={10_000}
                          value={entry.quantity}
                          aria-label={`Quantity of ${entry.name}`}
                          onChange={(event) =>
                            setQuantity(
                              entry.itemId,
                              Number(event.target.value),
                            )
                          }
                          className="ml-auto w-28 text-right"
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => remove(entry.itemId)}
                          aria-label={`Remove ${entry.name}`}
                        >
                          Remove
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label
                  htmlFor="craft-price-mode"
                  className="mb-1 block text-sm font-medium"
                >
                  Ingredient pricing
                </label>
                <select
                  id="craft-price-mode"
                  value={priceMode}
                  onChange={(event) =>
                    setPriceMode(event.target.value as CraftPriceMode)
                  }
                  className={selectClassName}
                >
                  <option value="buy-order">Buy orders (patient)</option>
                  <option value="instant-buy">
                    Instant buy (sell listings)
                  </option>
                </select>
              </div>
              <label className="flex h-9 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={useAccount && accountConnected === true}
                  disabled={accountConnected !== true}
                  onChange={(event) => setUseAccount(event.target.checked)}
                  className="size-4 accent-primary"
                />
                Use my account inventory
                {accountConnected !== true && (
                  <span className="text-muted-foreground">
                    (
                    <Link href="/account" className="underline">
                      connect API key
                    </Link>
                    )
                  </span>
                )}
              </label>
              <Button
                type="button"
                disabled={solving}
                onClick={() =>
                  void solve(
                    entries,
                    priceMode,
                    useAccount && accountConnected === true,
                  )
                }
              >
                {solving ? "Solving…" : "Compute shopping list"}
              </Button>
              <Button type="button" variant="outline" onClick={shareLink}>
                Share link
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  clear();
                  setResult(null);
                  setShareUrl(null);
                }}
              >
                Clear list
              </Button>
            </div>
            {shareUrl && (
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="break-all text-muted-foreground">
                  {shareUrl}
                </span>
                <CopyTextButton text={shareUrl} label="Copy link" />
              </p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-loss">
            {error}
          </p>
        )}
      </section>

      {result && (
        <section
          aria-labelledby="craft-result-heading"
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-1">
            <h2 id="craft-result-heading" className="text-lg font-semibold">
              Shopping list
            </h2>
            <FreshnessLine freshness={result.freshness} />
            <p className="text-sm text-muted-foreground">
              Solved over {formatCount(result.result.catalogSize)} reachable
              items with{" "}
              {result.result.priceMode === "buy-order"
                ? "buy-order"
                : "instant-buy"}{" "}
              ingredient pricing. Batch surplus from one target is not credited
              to another.
              {result.result.accountApplied &&
                " Your owned inventory was subtracted, and recipes are limited to your unlocks and discipline ratings."}
            </p>
          </div>

          {result.result.truncated && (
            <NoteCallout title="Catalog closure was capped">
              <p>
                This list reaches more items than the solver bound allows, so
                some deep ingredients may be priced as unavailable. Split the
                list to solve it in parts.
              </p>
            </NoteCallout>
          )}

          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border px-3 py-2">
              <dt className="text-xs text-muted-foreground">
                Total cost (incl. currency value)
              </dt>
              <dd className="mt-0.5 font-medium">
                <Money copper={result.result.totalCost} />
              </dd>
            </div>
            <div className="rounded-xl border px-3 py-2">
              <dt className="text-xs text-muted-foreground">
                Trading-post purchases
              </dt>
              <dd className="mt-0.5 font-medium">
                <Money copper={result.result.shoppingTotal} />
              </dd>
            </div>
            <div className="rounded-xl border px-3 py-2">
              <dt className="text-xs text-muted-foreground">Currency spent</dt>
              <dd className="mt-0.5 font-medium">
                {result.result.currencySpent.length === 0 ? (
                  "—"
                ) : (
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {result.result.currencySpent.map((spent, index) => (
                      <span
                        key={index}
                        className="inline-flex items-center gap-x-1.5"
                      >
                        <span className="tabular-nums">
                          {formatCount(Math.round(spent.amount))}
                        </span>
                        <CurrencyLabel
                          name={spent.currencyName ?? spent.currencyId}
                          icon={spent.currencyIcon}
                        />
                      </span>
                    ))}
                  </span>
                )}
              </dd>
            </div>
          </dl>

          <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Target</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead>Cheapest route</TableHead>
                  <TableHead className="text-right">Total cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.result.targets.map((target) => (
                  <TableRow key={target.itemId}>
                    <TableCell className={nameCellClassName}>
                      {target.name ? (
                        <ItemLink
                          id={target.itemId}
                          name={target.name}
                          icon={target.icon}
                          rarity={target.rarity}
                        />
                      ) : (
                        <span>Item {target.itemId}</span>
                      )}
                      {!target.feasible && (
                        <Badge variant="warning" className="ml-2">
                          infeasible
                          {target.reasons.length > 0 &&
                            `: ${target.reasons.join(", ")}`}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(target.quantity)}
                    </TableCell>
                    <TableCell className="capitalize text-muted-foreground">
                      {target.method ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={target.totalCost} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {result.result.shoppingList.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <h3 className="font-medium">Buy on the trading post</h3>
                <CopyTextButton text={shoppingText} label="Copy list" />
              </div>
              <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
                <Table className="min-w-[36rem]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">Quantity</TableHead>
                      <TableHead className="text-right">Unit price</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.result.shoppingList.map((entry) => (
                      <TableRow key={entry.itemId}>
                        <TableCell className={nameCellClassName}>
                          {entry.name ? (
                            <ItemLink
                              id={entry.itemId}
                              name={entry.name}
                              icon={entry.icon}
                              rarity={entry.rarity}
                            />
                          ) : (
                            <span>Item {entry.itemId}</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCount(entry.quantity)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Money copper={entry.unitPrice} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Money copper={entry.totalCost} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}

          {result.result.accountApplied &&
            result.result.ownedUsed.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="font-medium">Owned items used</h3>
                <ul className="text-sm text-muted-foreground">
                  {result.result.ownedUsed.map((used) => (
                    <li
                      key={used.itemId}
                      className="flex flex-wrap items-center gap-x-1.5"
                    >
                      <span>{formatCount(used.quantity)}×</span>
                      <ItemLink
                        id={used.itemId}
                        name={used.name ?? `Item ${used.itemId}`}
                        icon={used.icon}
                        rarity={used.rarity}
                        iconSize={18}
                        className="inline-flex"
                      />
                      <span>from your account</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

          {result.result.vendorPurchases.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="font-medium">Buy from vendors</h3>
              <ul className="text-sm text-muted-foreground">
                {result.result.vendorPurchases.map((purchase, index) => (
                  <li
                    key={index}
                    className="flex flex-wrap items-center gap-x-1.5"
                  >
                    <span>{formatCount(purchase.quantity)}×</span>
                    <ItemLink
                      id={purchase.itemId}
                      name={purchase.name ?? `Item ${purchase.itemId}`}
                      icon={purchase.icon}
                      rarity={purchase.rarity}
                      iconSize={18}
                      className="inline-flex"
                    />
                    <span>
                      for {formatCount(purchase.currencyAmount)}{" "}
                      {purchase.currencyName ?? purchase.currencyId}
                      {purchase.vendorName ? ` (${purchase.vendorName})` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result.result.crafts.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="font-medium">Craft / forge steps</h3>
              <ul className="text-sm text-muted-foreground">
                {result.result.crafts.map((step, index) => (
                  <li
                    key={index}
                    className="flex flex-wrap items-center gap-x-1.5"
                  >
                    <span>
                      {step.method === "forge" ? "Forge" : "Craft"}{" "}
                      {formatCount(step.batches)}×
                    </span>
                    <ItemLink
                      id={step.outputItemId}
                      name={step.outputName ?? `Item ${step.outputItemId}`}
                      icon={step.outputIcon}
                      rarity={step.outputRarity}
                      iconSize={18}
                      className="inline-flex"
                    />
                    <span>
                      (produces {formatCount(step.produced)}
                      {step.surplus > 0 &&
                        `, ${formatCount(step.surplus)} surplus`}
                      )
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
