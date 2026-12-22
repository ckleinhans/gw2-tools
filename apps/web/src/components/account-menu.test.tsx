import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/" as string | null }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));

import { ACCOUNT_LINKS, AccountMenu } from "@/components/account-menu";

describe("account menu", () => {
  it("links to the account page and account value", () => {
    expect(ACCOUNT_LINKS.map((link) => [link.label, link.href])).toEqual([
      ["Account / API key", "/account"],
      ["Account value", "/account/value"],
    ]);
  });

  it("renders a labeled, collapsed profile button", () => {
    pathname.current = "/";
    const html = renderToString(<AccountMenu />);
    expect(html).toContain('aria-label="Account"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('href="/account"');
    expect(html).toContain('href="/account/value"');
  });

  it("marks the current account page", () => {
    pathname.current = "/account/value";
    const html = renderToString(<AccountMenu />);
    expect(html).toContain('aria-current="page"');
  });
});
