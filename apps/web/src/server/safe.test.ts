import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/no-cache", () => ({
  optOutOfCache: vi.fn(async () => {}),
}));

import { optOutOfCache } from "@/server/no-cache";
import { safe } from "@/server/safe";

describe("safe", () => {
  it("returns the value and stays cacheable on success", async () => {
    vi.mocked(optOutOfCache).mockClear();
    await expect(safe("x", async () => 42, 0)).resolves.toBe(42);
    expect(optOutOfCache).not.toHaveBeenCalled();
  });

  it("opts out of cache when falling back, so empty renders are not cached", async () => {
    vi.mocked(optOutOfCache).mockClear();
    await expect(
      safe(
        "x",
        async () => {
          throw new Error("db down");
        },
        [],
      ),
    ).resolves.toEqual([]);
    expect(optOutOfCache).toHaveBeenCalledTimes(1);
  });
});
