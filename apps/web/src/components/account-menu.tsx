"use client";

import { CircleUserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Account destinations live behind the profile button in the header
 * instead of taking a slot in the primary nav. Same interaction model
 * as the nav menus: click to open, Escape or an outside click to
 * close, arrow keys move through the links.
 */
export const ACCOUNT_LINKS = [
  { href: "/account", label: "Account / API key" },
  { href: "/account/value", label: "Account value" },
] as const;

export function AccountMenu() {
  const pathname = usePathname();
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const open = openedOn !== null && openedOn === pathname;
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const active = pathname === "/account" || pathname?.startsWith("/account/");

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpenedOn(null);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function closeAndRefocus() {
    setOpenedOn(null);
    buttonRef.current?.focus();
  }

  function focusLink(position: "first" | "last") {
    requestAnimationFrame(() => {
      const links = rootRef.current?.querySelectorAll<HTMLAnchorElement>(
        "[data-account-panel] a",
      );
      if (!links || links.length === 0) return;
      links[position === "first" ? 0 : links.length - 1]?.focus();
    });
  }

  function onButtonKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      closeAndRefocus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpenedOn(pathname);
      focusLink(event.key === "ArrowDown" ? "first" : "last");
    }
  }

  function onPanelKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeAndRefocus();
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
      rootRef.current?.querySelectorAll<HTMLAnchorElement>(
        "[data-account-panel] a",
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
    <div
      ref={rootRef}
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setOpenedOn(null);
        }
      }}
    >
      <Button
        ref={buttonRef}
        variant="ghost"
        size="icon"
        aria-label="Account"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="account-panel"
        onClick={() => setOpenedOn(open ? null : pathname)}
        onKeyDown={onButtonKeyDown}
        className={cn(active && "bg-accent text-foreground")}
      >
        <CircleUserRound aria-hidden />
      </Button>
      <div
        id="account-panel"
        data-account-panel
        hidden={!open}
        onKeyDown={onPanelKeyDown}
        className="absolute right-0 top-full z-50 mt-1 w-56 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <ul role="menu" aria-label="Account" className="flex flex-col">
          {ACCOUNT_LINKS.map((link) => {
            const current = pathname === link.href;
            return (
              <li key={link.href} role="none">
                <Link
                  href={link.href}
                  role="menuitem"
                  aria-current={current ? "page" : undefined}
                  onClick={() => setOpenedOn(null)}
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
}
