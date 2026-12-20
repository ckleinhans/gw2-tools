"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

export const NAV_LINKS = [
  { href: "/", label: "Rankings" },
  { href: "/items", label: "Items" },
  { href: "/recipes", label: "Recipes" },
  { href: "/spread", label: "Spread" },
  { href: "/delta", label: "Delta" },
  { href: "/salvage", label: "Salvage" },
  { href: "/bags", label: "Bags" },
  { href: "/forge", label: "Forge" },
  { href: "/exchange", label: "Exchange" },
  { href: "/craft", label: "Craft list" },
  { href: "/craft-everything", label: "Craft everything" },
  { href: "/account", label: "Account" },
  { href: "/guide", label: "Guide" },
] as const;

export function NavLinks() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Primary"
      className="flex items-center gap-1 overflow-x-auto pb-1"
    >
      {NAV_LINKS.map((entry) => {
        const active =
          entry.href === "/"
            ? pathname === "/"
            : pathname === entry.href || pathname.startsWith(`${entry.href}/`);
        return (
          <Link
            key={entry.href}
            href={entry.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm font-medium hover:bg-accent hover:text-foreground",
              active ? "bg-accent text-foreground" : "text-muted-foreground",
            )}
          >
            {entry.label}
          </Link>
        );
      })}
    </nav>
  );
}
