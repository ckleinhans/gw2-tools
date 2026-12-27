import { describe, expect, it } from "vitest";

import {
  craftVsBuy,
  dailyCraftingEconomics,
  dailyCraftingItemName,
  dailyCraftingLabel,
  FALLBACK_DAILY_CRAFTING_IDS,
  formatResetCountdown,
  mergeDailyCraftingIds,
  msUntilDailyReset,
  nextDailyResetUtc,
} from "@/lib/daily-crafting";

describe("daily crafting labels", () => {
  it("maps the known API ids to their item names", () => {
    expect(dailyCraftingLabel("charged_quartz_crystal")).toBe(
      "Charged Quartz Crystal",
    );
    expect(dailyCraftingItemName("lump_of_mithrillium")).toBe(
      "Lump of Mithrillium",
    );
    expect(FALLBACK_DAILY_CRAFTING_IDS).toContain(
      "spool_of_thick_elonian_cord",
    );
    expect(FALLBACK_DAILY_CRAFTING_IDS).toHaveLength(5);
  });

  it("title-cases an id it has never seen, keeping small words small", () => {
    expect(dailyCraftingLabel("glob_of_something_new")).toBe(
      "Glob of Something New",
    );
    expect(dailyCraftingItemName("glob_of_something_new")).toBe(
      "Glob of Something New",
    );
  });
});

describe("mergeDailyCraftingIds", () => {
  it("orders known ids first, dedupes, and marks done ones", () => {
    const entries = mergeDailyCraftingIds(
      [
        "spool_of_silk_weaving_thread",
        "charged_quartz_crystal",
        "charged_quartz_crystal",
        "brand_new_thing",
        "lump_of_mithrillium",
      ],
      ["lump_of_mithrillium"],
    );
    expect(entries.map((entry) => entry.id)).toEqual([
      "charged_quartz_crystal",
      "lump_of_mithrillium",
      "spool_of_silk_weaving_thread",
      "brand_new_thing",
    ]);
    expect(entries.map((entry) => entry.done)).toEqual([
      false,
      true,
      false,
      false,
    ]);
  });

  it("keeps done unknown (null) when there is no account data", () => {
    const entries = mergeDailyCraftingIds(["charged_quartz_crystal"], null);
    expect(entries[0]?.done).toBeNull();
  });

  it("ignores empty ids", () => {
    expect(
      mergeDailyCraftingIds(["", "charged_quartz_crystal"], []),
    ).toHaveLength(1);
  });
});

describe("nextDailyResetUtc", () => {
  it("is the coming midnight UTC", () => {
    const now = new Date("2026-12-21T10:33:57.000Z");
    expect(nextDailyResetUtc(now).toISOString()).toBe(
      "2026-12-22T00:00:00.000Z",
    );
    expect(msUntilDailyReset(now)).toBe(
      Date.parse("2026-12-22T00:00:00.000Z") - now.getTime(),
    );
  });

  it("rolls to tomorrow at exactly midnight, when reset just happened", () => {
    const now = new Date("2026-12-22T00:00:00.000Z");
    expect(nextDailyResetUtc(now).toISOString()).toBe(
      "2026-12-23T00:00:00.000Z",
    );
    expect(msUntilDailyReset(now)).toBe(24 * 60 * 60 * 1000);
  });

  it("crosses month and year boundaries", () => {
    expect(
      nextDailyResetUtc(new Date("2026-12-31T23:59:59.000Z")).toISOString(),
    ).toBe("2027-01-01T00:00:00.000Z");
    expect(
      nextDailyResetUtc(new Date("2026-01-31T12:00:00.000Z")).toISOString(),
    ).toBe("2026-02-01T00:00:00.000Z");
  });

  it("does not mutate the date it was given", () => {
    const now = new Date("2026-12-21T10:00:00.000Z");
    nextDailyResetUtc(now);
    expect(now.toISOString()).toBe("2026-12-21T10:00:00.000Z");
  });
});

describe("formatResetCountdown", () => {
  it("formats hours, minutes, and seconds", () => {
    expect(formatResetCountdown(5 * 3600_000 + 12 * 60_000 + 9_000)).toBe(
      "5h 12m 09s",
    );
    expect(formatResetCountdown(12 * 60_000 + 5_000)).toBe("12m 05s");
    expect(formatResetCountdown(42_000)).toBe("42s");
    expect(formatResetCountdown(23 * 3600_000 + 59 * 60_000 + 59_000)).toBe(
      "23h 59m 59s",
    );
  });

  it("rounds a partial second up and reads zero as now", () => {
    expect(formatResetCountdown(1500)).toBe("2s");
    expect(formatResetCountdown(0)).toBe("now");
    expect(formatResetCountdown(-1000)).toBe("now");
  });
});

describe("craftVsBuy", () => {
  it("calls crafting cheaper, with the saving", () => {
    const verdict = craftVsBuy({
      costToCraft: 800,
      directBuy: 1000,
      tradable: true,
    });
    expect(verdict.kind).toBe("craft");
    expect(verdict.savingCopper).toBe(200);
  });

  it("calls buying cheaper, with the saving", () => {
    const verdict = craftVsBuy({
      costToCraft: 1200,
      directBuy: 1000,
      tradable: true,
    });
    expect(verdict.kind).toBe("buy");
    expect(verdict.savingCopper).toBe(200);
  });

  it("treats a gap within 2% as even", () => {
    expect(
      craftVsBuy({ costToCraft: 990, directBuy: 1000, tradable: true }).kind,
    ).toBe("even");
    expect(
      craftVsBuy({ costToCraft: 1000, directBuy: 1000, tradable: true }).kind,
    ).toBe("even");
  });

  it("says account-bound items cannot be bought instead", () => {
    const verdict = craftVsBuy({
      costToCraft: 800,
      directBuy: null,
      tradable: false,
    });
    expect(verdict.kind).toBe("account-bound");
    expect(verdict.savingCopper).toBeNull();
    expect(verdict.message).toContain("cannot buy it");
  });

  it("admits it when a price is missing", () => {
    expect(
      craftVsBuy({ costToCraft: null, directBuy: 1000, tradable: true }).kind,
    ).toBe("unknown");
    expect(
      craftVsBuy({ costToCraft: 800, directBuy: null, tradable: null }).kind,
    ).toBe("unknown");
  });
});

describe("dailyCraftingEconomics", () => {
  it("dashes opportunity cost for account-bound, keeps profit as sell value", () => {
    expect(
      dailyCraftingEconomics({
        tradable: false,
        directBuy: 999,
        sellValue: 20_000,
      }),
    ).toEqual({
      accountBound: true,
      opportunityCostCopper: null,
      profitCopper: 20_000,
    });
  });

  it("prices opportunity cost when the item can be purchased", () => {
    expect(
      dailyCraftingEconomics({
        tradable: true,
        directBuy: 1_000,
        sellValue: 900,
      }),
    ).toEqual({
      accountBound: false,
      opportunityCostCopper: 1_000,
      profitCopper: 900,
    });
    // Unknown tradability is not labelled bound.
    expect(
      dailyCraftingEconomics({
        tradable: null,
        directBuy: null,
        sellValue: null,
      }).accountBound,
    ).toBe(false);
  });
});
