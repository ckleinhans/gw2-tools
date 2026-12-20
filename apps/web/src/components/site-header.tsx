import { Coins } from "lucide-react";
import Link from "next/link";

import { SearchBox } from "@/components/search-box";
import { ThemeToggle } from "@/components/theme-toggle";

const NAV = [
  { href: "/", label: "Rankings" },
  { href: "/items", label: "Items" },
] as const;

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-3 px-4">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 font-semibold"
        >
          <Coins className="size-5 text-coin-gold" aria-hidden />
          <span>
            GW2 Tools{" "}
            <span className="hidden font-normal text-muted-foreground sm:inline">
              (unofficial)
            </span>
          </span>
        </Link>
        <nav aria-label="Primary" className="flex items-center gap-1">
          {NAV.map((entry) => (
            <Link
              key={entry.href}
              href={entry.href}
              className="rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {entry.label}
            </Link>
          ))}
        </nav>
        <SearchBox className="ml-auto w-full max-w-xs" />
        <ThemeToggle />
      </div>
    </header>
  );
}
