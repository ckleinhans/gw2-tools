"use client";

import { BookOpen, ChevronDown, LoaderCircle } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * Primary navigation, grouped by activity: what you are doing in game
 * rather than one long row of tabs. Events is a plain link and Guide
 * lives in the header as an icon button; there is no catch-all group.
 * Short labels keep all five top-level items on one row at phone
 * widths, full labels return from sm up, and the full name is always
 * the accessible name.
 */
export type NavGroupId =
  "trading-post" | "crafting" | "salvage-loot" | "currencies";

export interface NavLink {
  href: string;
  label: string;
}

export interface NavGroup {
  id: NavGroupId;
  label: string;
  shortLabel: string;
  links: readonly NavLink[];
}

export type NavItem =
  { kind: "group"; group: NavGroup } | { kind: "link"; link: NavLink };

export const NAV_ITEMS: readonly NavItem[] = [
  {
    kind: "group",
    group: {
      id: "trading-post",
      label: "Trading Post",
      shortLabel: "Trade",
      links: [
        { href: "/", label: "Rankings" },
        { href: "/items", label: "Items" },
        { href: "/spread", label: "Spread" },
        { href: "/delta", label: "Delta" },
        { href: "/velocity", label: "Velocity" },
      ],
    },
  },
  {
    kind: "group",
    group: {
      id: "crafting",
      label: "Crafting",
      shortLabel: "Craft",
      links: [
        { href: "/recipes", label: "Recipes" },
        { href: "/craft", label: "Craft list" },
        { href: "/craft-everything", label: "Craft everything" },
        { href: "/daily-crafting", label: "Daily crafting" },
        { href: "/crafting-leveling", label: "Leveling" },
      ],
    },
  },
  {
    kind: "group",
    group: {
      id: "salvage-loot",
      label: "Salvage & Loot",
      shortLabel: "Loot",
      links: [
        { href: "/salvage", label: "Salvage" },
        { href: "/bags", label: "Bags" },
        { href: "/forge", label: "Forge" },
        { href: "/precursor-simulator", label: "Precursor simulator" },
      ],
    },
  },
  {
    kind: "group",
    group: {
      id: "currencies",
      label: "Currencies",
      shortLabel: "Currencies",
      links: [
        { href: "/exchange", label: "Exchange" },
        { href: "/wallet", label: "Wallet" },
        { href: "/wizards-vault", label: "Wizard's Vault" },
      ],
    },
  },
  { kind: "link", link: { href: "/events", label: "Events" } },
];

/** The dropdown groups, in nav order. */
export const NAV_GROUPS: readonly NavGroup[] = NAV_ITEMS.flatMap((item) =>
  item.kind === "group" ? [item.group] : [],
);

/** Every destination as a flat list, in nav order. */
export const NAV_LINKS: readonly NavLink[] = NAV_ITEMS.flatMap((item) =>
  item.kind === "group" ? item.group.links : [item.link],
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

/** Spinner shown in a nav link while its navigation is pending. */
function PendingSpinner() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin" />
  );
}

/** Guide lives beside Account/theme as an icon button, freeing nav width. */
export function GuideButton() {
  const pathname = usePathname();
  const current = pathname === "/guide";
  return (
    <Link
      href="/guide"
      prefetch={true}
      aria-label="Guide"
      title="Guide"
      aria-current={current ? "page" : undefined}
      className={cn(
        "inline-flex size-9 shrink-0 items-center justify-center rounded-md hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        current ? "bg-accent text-foreground" : "text-muted-foreground",
      )}
    >
      <BookOpen aria-hidden className="size-5" />
    </Link>
  );
}

export function NavLinks() {
  const pathname = usePathname();
  const router = useRouter();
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

  // Dropdown panels are hidden until opened, so their links never
  // enter the viewport and Next never prefetches them; the first
  // click then waits on the full RSC payload. Prefetch the group's
  // destinations as soon as the button shows intent (hover, focus,
  // or touch down), before the menu even opens.
  const prefetchedGroups = useRef(new Set<NavGroupId>());
  function prefetchGroup(group: NavGroup) {
    if (prefetchedGroups.current.has(group.id)) return;
    prefetchedGroups.current.add(group.id);
    for (const link of group.links) router.prefetch(link.href);
  }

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

  // Compact on phones so all five items fit one row at 360px without
  // scrolling: short labels, 13px text, tight padding. From sm up the
  // full labels and roomier padding return.
  const itemClassName = (active: boolean) =>
    cn(
      "inline-flex items-center gap-0.5 whitespace-nowrap rounded-md px-1 py-1.5 text-[13px] font-medium hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-1 sm:px-2.5 sm:text-sm",
      active ? "bg-accent text-foreground" : "text-muted-foreground",
    );

  return (
    <nav
      ref={navRef}
      aria-label="Primary"
      className="relative flex flex-nowrap items-center justify-between gap-0.5 pb-1 sm:justify-start sm:gap-1"
      onBlur={(event) => {
        // Tabbing away from the nav entirely closes any open menu.
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setOpenGroupId(null);
        }
      }}
    >
      {NAV_ITEMS.map((item, itemIndex) => {
        if (item.kind === "link") {
          const current = item.link.href === currentHref;
          return (
            <Link
              key={item.link.href}
              href={item.link.href}
              prefetch={true}
              aria-current={current ? "page" : undefined}
              onClick={() => setOpenGroupId(null)}
              className={itemClassName(current)}
            >
              {item.link.label}
              <PendingSpinner />
            </Link>
          );
        }
        const group = item.group;
        const open = openGroupId === group.id;
        const active = currentGroupId === group.id;
        const panelId = `nav-panel-${group.id}`;
        // Right-hand groups open leftwards so the panel stays on screen.
        const alignRight = itemIndex >= 2;
        return (
          <div key={group.id} className="sm:relative">
            <button
              ref={(element) => {
                if (element) buttonRefs.current.set(group.id, element);
                else buttonRefs.current.delete(group.id);
              }}
              type="button"
              aria-label={group.label}
              aria-haspopup="true"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpenGroupId(open ? null : group.id)}
              onPointerEnter={() => prefetchGroup(group)}
              onPointerDown={() => prefetchGroup(group)}
              onFocus={() => prefetchGroup(group)}
              onKeyDown={(event) => onButtonKeyDown(event, group.id)}
              className={itemClassName(active || open)}
            >
              <span aria-hidden className="sm:hidden">
                {group.shortLabel}
              </span>
              <span aria-hidden className="hidden sm:inline">
                {group.label}
              </span>
              <ChevronDown
                aria-hidden
                className={cn(
                  "size-3 transition-transform sm:size-3.5",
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
                        prefetch={true}
                        role="menuitem"
                        aria-current={current ? "page" : undefined}
                        onClick={() => setOpenGroupId(null)}
                        className={cn(
                          "flex items-center gap-1.5 rounded-sm px-2.5 py-2 text-sm hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:py-1.5",
                          current
                            ? "bg-accent font-medium text-foreground"
                            : "text-muted-foreground",
                        )}
                      >
                        {link.label}
                        <PendingSpinner />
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
