"use client";

import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { useLayoutEffect, useRef, useState } from "react";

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
 * The window is the scroller, like other single-table pages: the
 * whole list flows in the page (no nested scroll region to trap
 * pagination/footer or resize with the mobile URL bar) and the
 * header row sticks under the site header. Header and rows share
 * fixed grid tracks (never auto): each row is its own grid, so auto
 * tracks sized to that row's prices and the columns wandered row to
 * row, misaligned with the header. This table fits the screen (no
 * sideways scroll), so the item column is uncapped and takes all
 * spare width; price tracks are only as wide as a price needs.
 * Font size matches shared tables.
 */
export function SearchResults({ results }: { results: ItemSummary[] }) {
  const parentRef = useRef<HTMLDivElement>(null);
  // Rows are positioned from the list's offset in the page, not
  // the document top. Measured after mount (and on resize, when
  // the header/filter above can change height).
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setScrollMargin(parentRef.current?.offsetTop ?? 0);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const virtualizer = useWindowVirtualizer({
    count: results.length,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    scrollMargin,
    // Without an initial rect the virtualizer's viewport is 0x0 during
    // SSR (and until it measures on the client), so getVirtualItems()
    // returns [] and the table body renders blank despite having rows.
    // Seed a plausible viewport; measurement replaces it after mount.
    initialRect: { width: 1024, height: 640 },
  });

  return (
    <div
      className={`-mx-3 w-[calc(100%+1.5rem)] border-y bg-card sm:mx-0 sm:w-full sm:border ${tableTextClassName}`}
    >
      <div
        className="sticky top-[var(--site-header-height)] z-30 grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] gap-2 border-b bg-card px-2 py-2 text-sm font-medium text-muted-foreground sm:grid-cols-[minmax(0,1fr)_7rem_7rem] sm:gap-4 sm:px-3"
        aria-hidden
      >
        <span>Item</span>
        <span className="text-right">Buy order</span>
        <span className="text-right">Sell list</span>
      </div>
      <div ref={parentRef} role="list" aria-label="Search results">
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
                  transform: `translateY(${virtualRow.start - virtualizer.options.scrollMargin}px)`,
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
