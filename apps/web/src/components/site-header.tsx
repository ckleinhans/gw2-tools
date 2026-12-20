import { Coins } from "lucide-react";
import Link from "next/link";

import { NavLinks } from "@/components/nav-links";
import { SearchBox } from "@/components/search-box";
import { ThemeToggle } from "@/components/theme-toggle";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 pt-2">
        <div className="flex h-11 items-center gap-3">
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
          <SearchBox className="ml-auto w-full max-w-xs" />
          <ThemeToggle />
        </div>
        <NavLinks />
      </div>
    </header>
  );
}
