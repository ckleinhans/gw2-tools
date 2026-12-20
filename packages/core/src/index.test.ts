import { describe, expect, it } from "vitest";

describe("core scaffold", () => {
  it("test harness runs", () => {
    // GW2 money is integer copper: 1 gold = 100 silver = 10_000 copper.
    expect(100 * 100).toBe(10_000);
  });
});
