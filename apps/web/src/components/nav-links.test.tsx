import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/" as string | null }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
  useRouter: () => ({ prefetch: vi.fn() }),
}));

import {
  NAV_GROUPS,
  NAV_ITEMS,
  NAV_LINKS,
  GuideButton,
  NavLinks,
  activeNavGroupId,
  activeNavHref,
} from "@/components/nav-links";

describe("grouped nav structure", () => {
  it("groups every destination under the expected heading", () => {
    expect(
      NAV_ITEMS.map((item) =>
        item.kind === "group"
          ? [
              item.group.label,
              item.group.shortLabel,
              item.group.links.map((link) => [link.label, link.href]),
            ]
          : ["link", item.link.label, item.link.href],
      ),
    ).toEqual([
      [
        "Trading Post",
        "Trade",
        [
          ["Rankings", "/"],
          ["Items", "/items"],
          ["Spread", "/spread"],
          ["Delta", "/delta"],
          ["Velocity", "/velocity"],
        ],
      ],
      [
        "Crafting",
        "Craft",
        [
          ["Recipes", "/recipes"],
          ["Craft list", "/craft"],
          ["Craft everything", "/craft-everything"],
          ["Daily crafting", "/daily-crafting"],
          ["Leveling", "/crafting-leveling"],
        ],
      ],
      [
        "Salvage & Loot",
        "Loot",
        [
          ["Salvage", "/salvage"],
          ["Bags", "/bags"],
          ["Forge", "/forge"],
          ["Precursor simulator", "/precursor-simulator"],
        ],
      ],
      [
        "Currencies",
        "Currencies",
        [
          ["Exchange", "/exchange"],
          ["Wallet", "/wallet"],
          ["Wizard's Vault", "/wizards-vault"],
        ],
      ],
      ["link", "Events", "/events"],
    ]);
  });

  it("keeps every destination from the old flat nav, with no duplicates", () => {
    const hrefs = NAV_LINKS.map((link) => link.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const href of [
      "/",
      "/items",
      "/recipes",
      "/spread",
      "/delta",
      "/salvage",
      "/bags",
      "/forge",
      "/exchange",
      "/craft",
      "/craft-everything",
      "/wallet",
      "/events",
    ]) {
      expect(hrefs).toContain(href);
    }
  });
});

describe("active nav matching", () => {
  it("matches the home page only exactly", () => {
    expect(activeNavHref("/")).toBe("/");
    expect(activeNavGroupId("/")).toBe("trading-post");
  });

  it("matches nested pages to their section", () => {
    expect(activeNavHref("/items/19683-iron-ingot")).toBe("/items");
    expect(activeNavGroupId("/items/19683-iron-ingot")).toBe("trading-post");
    expect(activeNavHref("/velocity")).toBe("/velocity");
    expect(activeNavGroupId("/daily-crafting")).toBe("crafting");
    expect(activeNavGroupId("/wizards-vault")).toBe("currencies");
    expect(activeNavGroupId("/events")).toBeNull();
  });

  it("leaves the guide to the header icon button", () => {
    expect(activeNavHref("/guide")).toBeNull();
    pathname.current = "/guide";
    const html = renderToString(<GuideButton />);
    expect(html).toContain('href="/guide"');
    expect(html).toContain('aria-label="Guide"');
    expect(html).toContain('title="Guide"');
    expect(html).toContain('aria-current="page"');
  });

  it("leaves account pages to the header account button", () => {
    expect(activeNavHref("/account")).toBeNull();
    expect(activeNavHref("/account/value")).toBeNull();
    expect(activeNavGroupId("/account/value")).toBeNull();
  });

  it("does not confuse similarly named routes", () => {
    expect(activeNavHref("/craft-everything")).toBe("/craft-everything");
    expect(activeNavHref("/craft")).toBe("/craft");
    expect(activeNavHref("/itemsfoo")).toBeNull();
    expect(activeNavHref("/no-such-page")).toBeNull();
    expect(activeNavGroupId("/no-such-page")).toBeNull();
    expect(activeNavHref(null)).toBeNull();
    expect(activeNavGroupId(null)).toBeNull();
  });
});

describe("grouped nav rendering", () => {
  it("renders a disclosure button per group, closed by default", () => {
    pathname.current = "/";
    const html = renderToString(<NavLinks />);
    for (const group of NAV_GROUPS) {
      // React escapes & in markup ("Salvage &amp; Loot").
      const escaped = group.label.replaceAll("&", "&amp;");
      expect(html).toContain(escaped);
      expect(html).toContain(group.shortLabel);
      expect(html).toContain(`aria-label="${escaped}"`);
      expect(html).toContain(`aria-controls="nav-panel-${group.id}"`);
    }
    expect(html.match(/aria-haspopup="true"/g)).toHaveLength(NAV_GROUPS.length);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(
      NAV_GROUPS.length,
    );
    expect(html).not.toContain('aria-expanded="true"');
    // Panels are present but hidden until opened, so every link is in
    // the markup without being focusable while closed.
    expect(html.match(/hidden=""/g)).toHaveLength(NAV_GROUPS.length);
    for (const link of NAV_LINKS) {
      expect(html).toContain(`href="${link.href}"`);
    }
  });

  it("marks only the current page and highlights its group", () => {
    pathname.current = "/wizards-vault";
    const html = renderToString(<NavLinks />);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain('href="/wizards-vault"');
    // The Currencies group button carries the active styling.
    const profitButton = html.match(
      /<button[^>]*aria-controls="nav-panel-currencies"[^>]*>/,
    )?.[0];
    expect(profitButton).toMatch(/\sbg-accent\s/);
    const tradingButton = html.match(
      /<button[^>]*aria-controls="nav-panel-trading-post"[^>]*>/,
    )?.[0];
    expect(tradingButton).not.toMatch(/\sbg-accent\s/);
  });

  it("uses a full-width panel on small screens", () => {
    pathname.current = "/events";
    const html = renderToString(<NavLinks />);
    expect(html).toContain("inset-x-0");
    expect(html).toContain("sm:inset-x-auto");
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    // Events is a plain link now: it carries the current-page marking
    // and active styling itself, with no group button highlighted.
    const eventsLink = html.match(/<a[^>]*href="\/events"[^>]*>/)?.[0];
    expect(eventsLink).toContain('aria-current="page"');
    expect(eventsLink).toMatch(/\sbg-accent\s/);
  });
});
