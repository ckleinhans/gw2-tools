import { describe, expect, it } from "vitest";

import { clientKey, SlidingWindowLimiter } from "@/server/rate-limit";

describe("SlidingWindowLimiter", () => {
  it("allows up to the limit, then blocks until the window slides", () => {
    let now = 1_000;
    const limiter = new SlidingWindowLimiter(() => now);
    expect(limiter.check("k", 2, 1000).allowed).toBe(true);
    now += 100;
    expect(limiter.check("k", 2, 1000).allowed).toBe(true);
    now += 100;
    const blocked = limiter.check("k", 2, 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(800);
    // Other keys are independent.
    expect(limiter.check("other", 2, 1000).allowed).toBe(true);
    now += 801;
    expect(limiter.check("k", 2, 1000).allowed).toBe(true);
  });
});

describe("clientKey", () => {
  const request = (headers: Record<string, string>) =>
    new Request("https://example.test/api/account/session", { headers });

  it("ignores proxy headers unless TRUST_PROXY_HEADERS=true", () => {
    const spoofed = request({
      "cf-connecting-ip": "203.0.113.9",
      "x-forwarded-for": "203.0.113.10",
    });
    expect(clientKey(spoofed, {})).toBe("ip:direct");
    expect(clientKey(spoofed, { TRUST_PROXY_HEADERS: "true" })).toBe(
      "ip:203.0.113.9",
    );
    expect(
      clientKey(request({ "x-forwarded-for": "198.51.100.1, 203.0.113.1" }), {
        TRUST_PROXY_HEADERS: "true",
      }),
    ).toBe("ip:198.51.100.1");
  });
});
