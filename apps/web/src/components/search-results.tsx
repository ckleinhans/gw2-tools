"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef } from "react";

import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import { Badge } from "@/components/ui/badge";
import { formatCount } from "@/lib/format";
import type { ItemSummary } from "@/lib/types";

const ROW_HEIGHT = 57;

/**
 * Virtualized search results (TanStack Virtual): only visible rows
 * mount, so a 50-row page with icons stays cheap to render/scroll.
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
    <div className="overflow-hidden rounded-xl border">
      <div
        className="grid grid-cols-[1fr_auto_auto] gap-2 border-b bg-muted/50 px-3 py-2 text-sm font-medium text-muted-foreground sm:grid-cols-[1fr_10rem_10rem] sm:gap-4 sm:px-4"
        aria-hidden
      >
        <span>Item</span>
        <span className="text-right">Buy order</span>
        <span className="text-right">Sell list</span>
      </div>
      <div
        ref={parentRef}
        className="max-h-[70vh] overflow-y-auto"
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
                className="absolute left-0 top-0 grid w-full grid-cols-[1fr_auto_auto] items-center gap-2 border-b px-3 last:border-0 hover:bg-muted/50 sm:grid-cols-[1fr_10rem_10rem] sm:gap-4 sm:px-4"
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
                  {!item.tradable && (
                    <Badge variant="outline" className="hidden sm:inline-flex">
                      Not tradable
                    </Badge>
                  )}
                </div>
                <div className="text-right">
                  <Money copper={item.buyPrice} />
                  <div className="text-xs text-muted-foreground">
                    {item.buyQuantity !== null
                      ? `${formatCount(item.buyQuantity)} orders`
                      : ""}
                  </div>
                </div>
                <div className="text-right">
                  <Money copper={item.sellPrice} />
                  <div className="text-xs text-muted-foreground">
                    {item.sellQuantity !== null
                      ? `${formatCount(item.sellQuantity)} listed`
                      : ""}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
