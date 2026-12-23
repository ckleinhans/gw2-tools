import Link from "next/link";

import { AccountMenu } from "@/components/account-menu";
import { BrandMark } from "@/components/brand-mark";
import { NavLinks } from "@/components/nav-links";
import { SiteHeaderHeight } from "@/components/site-header-height";
import { SearchBox } from "@/components/search-box";
import { ThemeToggle } from "@/components/theme-toggle";

export function SiteHeader() {
  // Solid background, no backdrop-blur, own compositing layer
  // (transform-gpu): iOS Safari repaints sticky elements badly while
  // its bottom toolbar expands and collapses during scroll,
  // ghosting the content under them.
  return (
    <header
      data-site-header
      className="sticky top-0 z-40 transform-gpu border-b bg-background"
    >
      <SiteHeaderHeight />
      <div className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-1 px-3 pt-2 sm:px-4">
        {/* On phones the search drops to its own full-width row
            below the logo instead of squeezing next to it. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:h-11 sm:flex-nowrap">
          <Link
            href="/"
            className="mr-auto flex min-h-11 shrink-0 items-center gap-2 font-semibold sm:mr-0 sm:min-h-0"
          >
            <BrandMark className="size-9 shrink-0" />
            <span>
              GW2 Tools{" "}
              <span className="hidden font-normal text-muted-foreground sm:inline">
                (unofficial)
              </span>
            </span>
          </Link>
          <SearchBox className="order-3 w-full min-w-0 pb-1 sm:order-none sm:ml-auto sm:max-w-xs sm:pb-0" />
          <AccountMenu />
          <ThemeToggle />
        </div>
        <NavLinks />
      </div>
    </header>
  );
}
