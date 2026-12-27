"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef } from "react";

import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import { tableTextClassName } from "@/components/ui/table";
import { formatCount } from "@/lib/format";
import type { ItemSummary } from "@/lib/types";

const ROW_HEIGHT = 57;

/**
 * One price cell. A missing price says why in words instead of a bare
 * dash: non-tradable items can never have trading-post prices, and a
 * tradable item with no demand or supply is a different thing.
 */
function PriceCell({
  copper,
  quantity,
  quantityLabel,
  tradable,
  missingLabel,
}: {
  copper: number | null;
  quantity: number | null;
  quantityLabel: string;
  tradable: boolean;
  missingLabel: string;
}) {
  if (copper === null) {
    return (
      <div className="text-right text-xs text-muted-foreground">
        {tradable ? missingLabel : "Not tradable"}
      </div>
    );
  }
  return (
    <div className="text-right">
      <Money copper={copper} />
      <div className="text-xs text-muted-foreground">
        {quantity !== null ? `${formatCount(quantity)} ${quantityLabel}` : ""}
      </div>
    </div>
  );
}

/**
 * Virtualized search results (TanStack Virtual): only visible rows
 * mount, so a 50-row page with icons stays cheap to render/scroll.
 * Like other single-table pages it fills a full-screen region below
 * the site header (svh, so the URL bar collapsing does not resize
 * it), header row pinned at the region's top. Header and rows share
 * fixed grid tracks (never auto): each row is its own grid, so auto
 * tracks sized to that row's prices and the columns wandered row to
 * row, misaligned with the header. This table fits the screen (no
 * sideways scroll), so the item column is uncapped and takes all
 * spare width; price tracks are only as wide as a price needs.
 * Font size matches shared tables.
 */
export function SearchResults({ results }: { results: ItemSummary[] }) {
  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: results.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    // Without an initial rect the virtualizer's viewport is 0x0 during
    // SSR (and until it measures on the client), so getVirtualItems()
    // returns [] and the table body renders blank despite having rows.
    // Seed a plausible viewport; measurement replaces it after mount.
    initialRect: { width: 1024, height: 640 },
  });

  return (
    <div
      className={`-mx-3 flex max-h-[calc(100svh-var(--site-header-height))] w-[calc(100%+1.5rem)] flex-col border-y bg-card sm:mx-0 sm:w-full sm:border ${tableTextClassName}`}
    >
      <div
        className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] gap-2 border-b bg-card px-2 py-2 text-sm font-medium text-muted-foreground sm:grid-cols-[minmax(0,1fr)_7rem_7rem] sm:gap-4 sm:px-3"
        aria-hidden
      >
        <span>Item</span>
        <span className="text-right">Buy order</span>
        <span className="text-right">Sell list</span>
      </div>
      <div
        ref={parentRef}
        className="scrollbar-thin min-h-0 overflow-y-auto"
        role="list"
        aria-label="Search results"
      >
        <div
          className="relative w-full"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const item = results[virtualRow.index]!;
            return (
              <div
                key={item.id}
                role="listitem"
                className="absolute left-0 top-0 grid w-full grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] items-center gap-2 border-b px-2 last:border-0 hover:bg-muted/50 sm:grid-cols-[minmax(0,1fr)_7rem_7rem] sm:gap-4 sm:px-3"
                style={{
                  height: ROW_HEIGHT,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <ItemLink
                    id={item.id}
                    name={item.name}
                    icon={item.icon}
                    rarity={item.rarity}
                    iconSize={32}
                  />
                  <span className="hidden shrink-0 text-xs text-muted-foreground md:inline">
                    {item.type}
                    {item.level > 0 ? ` · Lv ${item.level}` : ""}
                  </span>
                </div>
                <PriceCell
                  copper={item.buyPrice}
                  quantity={item.buyQuantity}
                  quantityLabel="demand"
                  tradable={item.tradable}
                  missingLabel="No demand"
                />
                <PriceCell
                  copper={item.sellPrice}
                  quantity={item.sellQuantity}
                  quantityLabel="supply"
                  tradable={item.tradable}
                  missingLabel="No supply"
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
