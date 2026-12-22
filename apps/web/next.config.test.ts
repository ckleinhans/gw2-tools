import { describe, expect, it } from "vitest";

import nextConfig from "./next.config";

describe("next.config headers", () => {
  it("sets security headers everywhere and cache policy by route class", async () => {
    const rules = await nextConfig.headers!();
    const bySource = new Map(
      rules.map((rule) => [
        rule.source,
        new Map(rule.headers.map((h) => [h.key, h.value])),
      ]),
    );

    const security = bySource.get("/:path*")!;
    expect(security.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(security.get("X-Content-Type-Options")).toBe("nosniff");
    expect(security.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
    expect(security.get("Strict-Transport-Security")).toContain("max-age=");

    expect(bySource.get("/_next/static/:path*")!.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(bySource.get("/favicon.ico")!.get("Cache-Control")).toContain(
      "max-age=86400",
    );

    for (const source of [
      "/account",
      "/account/:path*",
      "/api/account",
      "/api/account/:path*",
      "/api/craft",
    ]) {
      expect(bySource.get(source)!.get("Cache-Control")).toBe("no-store");
    }

    // Anonymous API routes keep their handler-set public caching.
    expect(bySource.has("/api/:path*")).toBe(false);
  });
});
