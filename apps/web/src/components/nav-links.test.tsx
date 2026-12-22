import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/" as string | null }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));

import {
  NAV_GROUPS,
  NAV_LINKS,
  NavLinks,
  activeNavGroupId,
  activeNavHref,
} from "@/components/nav-links";

describe("grouped nav structure", () => {
  it("groups every destination under the expected heading", () => {
    expect(
      NAV_GROUPS.map((group) => [
        group.label,
        group.links.map((link) => [link.label, link.href]),
      ]),
    ).toEqual([
      [
        "Market",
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
        [
          ["Recipes", "/recipes"],
          ["Craft list", "/craft"],
          ["Craft everything", "/craft-everything"],
          ["Daily crafting", "/daily-crafting"],
        ],
      ],
      [
        "Profit tools",
        [
          ["Salvage", "/salvage"],
          ["Bags", "/bags"],
          ["Forge", "/forge"],
          ["Precursor simulator", "/precursor-simulator"],
          ["Exchange", "/exchange"],
          ["Currencies", "/currencies"],
          ["Wizard's Vault", "/wizards-vault"],
        ],
      ],
      [
        "Account",
        [
          ["Account", "/account"],
          ["Account value", "/account/value"],
        ],
      ],
      [
        "More",
        [
          ["Timers", "/timers"],
          ["Treasures", "/treasures"],
          ["Guide", "/guide"],
        ],
      ],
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
      "/account",
      "/guide",
    ]) {
      expect(hrefs).toContain(href);
    }
  });
});

describe("active nav matching", () => {
  it("matches the home page only exactly", () => {
    expect(activeNavHref("/")).toBe("/");
    expect(activeNavGroupId("/")).toBe("market");
  });

  it("matches nested pages to their section", () => {
    expect(activeNavHref("/items/19683-iron-ingot")).toBe("/items");
    expect(activeNavGroupId("/items/19683-iron-ingot")).toBe("market");
    expect(activeNavHref("/velocity")).toBe("/velocity");
    expect(activeNavGroupId("/daily-crafting")).toBe("crafting");
    expect(activeNavGroupId("/wizards-vault")).toBe("profit-tools");
    expect(activeNavGroupId("/timers")).toBe("more");
  });

  it("prefers the longest match for account value", () => {
    expect(activeNavHref("/account")).toBe("/account");
    expect(activeNavHref("/account/value")).toBe("/account/value");
    expect(activeNavGroupId("/account/value")).toBe("account");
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
      expect(html).toContain(group.label);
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
    pathname.current = "/account/value";
    const html = renderToString(<NavLinks />);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain('href="/account/value"');
    // The Account group button carries the active styling.
    const accountButton = html.match(
      /<button[^>]*aria-controls="nav-panel-account"[^>]*>/,
    )?.[0];
    expect(accountButton).toMatch(/\sbg-accent\s/);
    const marketButton = html.match(
      /<button[^>]*aria-controls="nav-panel-market"[^>]*>/,
    )?.[0];
    expect(marketButton).not.toMatch(/\sbg-accent\s/);
  });

  it("uses a full-width panel on small screens", () => {
    pathname.current = "/timers";
    const html = renderToString(<NavLinks />);
    expect(html).toContain("inset-x-0");
    expect(html).toContain("sm:inset-x-auto");
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });
});
