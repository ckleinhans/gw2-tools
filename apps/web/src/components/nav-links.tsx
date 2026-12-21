"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * Primary navigation, grouped by what you are trying to do rather than as
 * one long row of tabs. Some destinations land with later work in this
 * stack, so a link may 404 until everything is merged; that is expected.
 */
export type NavGroupId =
  "market" | "crafting" | "profit-tools" | "account" | "more";

export interface NavLink {
  href: string;
  label: string;
}

export interface NavGroup {
  id: NavGroupId;
  label: string;
  links: readonly NavLink[];
}

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: "market",
    label: "Market",
    links: [
      { href: "/", label: "Rankings" },
      { href: "/items", label: "Items" },
      { href: "/spread", label: "Spread" },
      { href: "/delta", label: "Delta" },
      { href: "/velocity", label: "Velocity" },
    ],
  },
  {
    id: "crafting",
    label: "Crafting",
    links: [
      { href: "/recipes", label: "Recipes" },
      { href: "/craft", label: "Craft list" },
      { href: "/craft-everything", label: "Craft everything" },
      { href: "/daily-crafting", label: "Daily crafting" },
    ],
  },
  {
    id: "profit-tools",
    label: "Profit tools",
    links: [
      { href: "/salvage", label: "Salvage" },
      { href: "/bags", label: "Bags" },
      { href: "/forge", label: "Forge" },
      { href: "/precursor-simulator", label: "Precursor simulator" },
      { href: "/exchange", label: "Exchange" },
      { href: "/currencies", label: "Currencies" },
      { href: "/wizards-vault", label: "Wizard's Vault" },
    ],
  },
  {
    id: "account",
    label: "Account",
    links: [
      { href: "/account", label: "Account" },
      { href: "/account/value", label: "Account value" },
    ],
  },
  {
    id: "more",
    label: "More",
    links: [
      { href: "/timers", label: "Timers" },
      { href: "/treasures", label: "Treasures" },
      { href: "/guide", label: "Guide" },
    ],
  },
];

/** Every destination as a flat list, in grouped order. */
export const NAV_LINKS: readonly NavLink[] = NAV_GROUPS.flatMap(
  (group) => group.links,
);

/**
 * The href that best matches a pathname, or null when nothing does.
 * The longest match wins, so /account/value highlights "Account value"
 * rather than its parent "Account", and "/" only ever matches itself.
 */
export function activeNavHref(pathname: string | null): string | null {
  if (!pathname) return null;
  let best: string | null = null;
  for (const link of NAV_LINKS) {
    const matches =
      link.href === "/"
        ? pathname === "/"
        : pathname === link.href || pathname.startsWith(`${link.href}/`);
    if (matches && (best === null || link.href.length > best.length)) {
      best = link.href;
    }
  }
  return best;
}

/** The group containing the current page, for highlighting its button. */
export function activeNavGroupId(pathname: string | null): NavGroupId | null {
  const href = activeNavHref(pathname);
  if (href === null) return null;
  return (
    NAV_GROUPS.find((group) => group.links.some((link) => link.href === href))
      ?.id ?? null
  );
}

export function NavLinks() {
  const pathname = usePathname();
  // Remember which page the menu was opened on: navigating anywhere,
  // including browser back/forward, then closes it without an effect.
  const [opened, setOpened] = useState<{
    groupId: NavGroupId;
    pathname: string | null;
  } | null>(null);
  const openGroupId =
    opened !== null && opened.pathname === pathname ? opened.groupId : null;
  const setOpenGroupId = (groupId: NavGroupId | null) =>
    setOpened(groupId === null ? null : { groupId, pathname });
  const navRef = useRef<HTMLElement>(null);
  const buttonRefs = useRef(new Map<NavGroupId, HTMLButtonElement>());

  const currentHref = activeNavHref(pathname);
  const currentGroupId = activeNavGroupId(pathname);

  // Clicking or tapping outside the nav closes it. Opening is click-only,
  // never hover, so touch and keyboard users get the same behavior.
  useEffect(() => {
    if (openGroupId === null) return;
    function onPointerDown(event: PointerEvent) {
      if (!navRef.current?.contains(event.target as Node)) {
        setOpened(null);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [openGroupId]);

  function closeAndRefocus(groupId: NavGroupId) {
    setOpenGroupId(null);
    buttonRefs.current.get(groupId)?.focus();
  }

  function focusPanelLink(groupId: NavGroupId, position: "first" | "last") {
    // Wait for the panel to unhide before moving focus into it.
    requestAnimationFrame(() => {
      const links = navRef.current?.querySelectorAll<HTMLAnchorElement>(
        `[data-nav-panel="${groupId}"] a`,
      );
      if (!links || links.length === 0) return;
      links[position === "first" ? 0 : links.length - 1]?.focus();
    });
  }

  function onButtonKeyDown(event: React.KeyboardEvent, groupId: NavGroupId) {
    if (event.key === "Escape" && openGroupId === groupId) {
      event.preventDefault();
      closeAndRefocus(groupId);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpenGroupId(groupId);
      focusPanelLink(groupId, event.key === "ArrowDown" ? "first" : "last");
    }
  }

  function onPanelKeyDown(event: React.KeyboardEvent, groupId: NavGroupId) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeAndRefocus(groupId);
      return;
    }
    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }
    const links = Array.from(
      navRef.current?.querySelectorAll<HTMLAnchorElement>(
        `[data-nav-panel="${groupId}"] a`,
      ) ?? [],
    );
    if (links.length === 0) return;
    event.preventDefault();
    const index = links.indexOf(document.activeElement as HTMLAnchorElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? links.length - 1
          : event.key === "ArrowDown"
            ? (index + 1) % links.length
            : (index - 1 + links.length) % links.length;
    links[next]?.focus();
  }

  return (
    <nav
      ref={navRef}
      aria-label="Primary"
      className="relative flex flex-wrap items-center gap-1 pb-1"
      onBlur={(event) => {
        // Tabbing away from the nav entirely closes any open menu.
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setOpenGroupId(null);
        }
      }}
    >
      {NAV_GROUPS.map((group, groupIndex) => {
        const open = openGroupId === group.id;
        const active = currentGroupId === group.id;
        const panelId = `nav-panel-${group.id}`;
        // Right-hand groups open leftwards so the panel stays on screen.
        const alignRight = groupIndex >= NAV_GROUPS.length - 2;
        return (
          <div key={group.id} className="sm:relative">
            <button
              ref={(element) => {
                if (element) buttonRefs.current.set(group.id, element);
                else buttonRefs.current.delete(group.id);
              }}
              type="button"
              aria-haspopup="true"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpenGroupId(open ? null : group.id)}
              onKeyDown={(event) => onButtonKeyDown(event, group.id)}
              className={cn(
                "inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm font-medium hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active || open
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground",
              )}
            >
              {group.label}
              <ChevronDown
                aria-hidden
                className={cn(
                  "size-3.5 transition-transform",
                  open && "rotate-180",
                )}
              />
            </button>
            <div
              id={panelId}
              data-nav-panel={group.id}
              hidden={!open}
              onKeyDown={(event) => onPanelKeyDown(event, group.id)}
              className={cn(
                // Full-width sheet under the header on small screens, a
                // dropdown anchored to the group button from sm up.
                "absolute inset-x-0 top-full z-50 mt-1 rounded-md border bg-popover p-1 text-popover-foreground shadow-md",
                "sm:inset-x-auto sm:w-64",
                alignRight ? "sm:right-0" : "sm:left-0",
              )}
            >
              <ul
                role="menu"
                aria-label={group.label}
                className="flex flex-col"
              >
                {group.links.map((link) => {
                  const current = link.href === currentHref;
                  return (
                    <li key={link.href} role="none">
                      <Link
                        href={link.href}
                        role="menuitem"
                        aria-current={current ? "page" : undefined}
                        onClick={() => setOpenGroupId(null)}
                        className={cn(
                          "block rounded-sm px-2.5 py-2 text-sm hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:py-1.5",
                          current
                            ? "bg-accent font-medium text-foreground"
                            : "text-muted-foreground",
                        )}
                      >
                        {link.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        );
      })}
    </nav>
  );
}
