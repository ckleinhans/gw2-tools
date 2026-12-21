"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { ItemIcon, rarityClass } from "@/components/item-link";
import { Money } from "@/components/money";
import { Input } from "@/components/ui/input";
import { itemHref } from "@/lib/format";
import type { ItemSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

interface SearchResponse {
  results: ItemSummary[];
  total: number;
}

async function fetchSearch(q: string, signal: AbortSignal) {
  const response = await fetch(
    `/api/search?q=${encodeURIComponent(q)}&limit=8`,
    { signal },
  );
  if (!response.ok) throw new Error(`search failed: ${response.status}`);
  return (await response.json()) as SearchResponse;
}

/**
 * Header item search: debounced, cancellable, keep-previous-data via
 * TanStack Query against the internal /api/search route. Enter goes
 * to the full /items search page.
 */
export function SearchBox({ className }: { className?: string }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value.trim()), 200);
    return () => clearTimeout(timer);
  }, [value]);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const query = useQuery({
    queryKey: ["item-search", debounced],
    queryFn: ({ signal }) => fetchSearch(debounced, signal),
    enabled: debounced.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  const showDropdown = open && debounced.length >= 2;

  return (
    <div ref={containerRef} className={cn("relative", className)}>
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          setOpen(false);
          const q = value.trim();
          router.push(q ? `/items?q=${encodeURIComponent(q)}` : "/items");
        }}
      >
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          type="search"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
          }}
          placeholder="Search items…"
          aria-label="Search items"
          className="pl-8"
          autoComplete="off"
        />
      </form>
      {showDropdown && (
        <div className="absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md">
          {query.isPending ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">
              Searching…
            </p>
          ) : query.isError ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">
              Search unavailable right now.
            </p>
          ) : query.data.results.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">
              No items match “{debounced}”.
            </p>
          ) : (
            <ul>
              {query.data.results.map((item) => (
                <li key={item.id}>
                  <Link
                    href={itemHref(item.id, item.name)}
                    onClick={() => setOpen(false)}
                    className="flex min-h-11 items-center gap-2 px-3 py-2 text-sm hover:bg-accent"
                  >
                    <ItemIcon icon={item.icon} size={24} />
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate font-medium",
                        rarityClass(item.rarity),
                      )}
                    >
                      {item.name}
                    </span>
                    <Money copper={item.sellPrice} className="text-xs" />
                  </Link>
                </li>
              ))}
              <li className="border-t">
                <Link
                  href={`/items?q=${encodeURIComponent(debounced)}`}
                  onClick={() => setOpen(false)}
                  className="flex min-h-11 items-center px-3 py-2 text-sm text-muted-foreground hover:bg-accent"
                >
                  See all {query.data.total.toLocaleString("en-US")} results
                </Link>
              </li>
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
