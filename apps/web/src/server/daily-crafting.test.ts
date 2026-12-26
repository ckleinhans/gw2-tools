import * as schema from "@gw2-tools/db";
import { describe, expect, it } from "vitest";

import type { AccountSession } from "@/server/account-session";
import {
  getDailyCrafting,
  type DailyCraftingDeps,
} from "@/server/daily-crafting";
import { freshSeededDb } from "@/test-utils";

const NOW = Date.parse("2026-12-21T10:00:00.000Z");

function deps(
  overrides: Partial<DailyCraftingDeps["client"]> = {},
): DailyCraftingDeps {
  return {
    now: () => NOW,
    client: {
      dailyCraftingIds: async () => [
        "lump_of_mithrillium",
        "charged_quartz_crystal",
      ],
      accountDailyCrafting: async () => ["charged_quartz_crystal"],
      ...overrides,
    },
  };
}

function session(scopes: AccountSession["scopes"]): AccountSession {
  return {
    subtoken: "test-subtoken",
    scopes,
    accountName: "Example.1234",
    expiresAt: NOW + 60_000,
  };
}

describe("getDailyCrafting", () => {
  it("shows the public list with unknown done marks and no session", async () => {
    const data = await getDailyCrafting(null, null, deps());
    expect(data.source).toBe("api");
    expect(data.rows.map((row) => row.id)).toEqual([
      "charged_quartz_crystal",
      "lump_of_mithrillium",
    ]);
    expect(data.rows.every((row) => row.done === null)).toBe(true);
    expect(data.account).toMatchObject({
      connected: false,
      doneKnown: false,
      doneCount: 0,
    });
    expect(data.warnings).toEqual([]);
    // No catalog: rows are names and notes only, verdicts admit it.
    expect(data.rows[0]?.item).toBeNull();
    expect(data.rows[0]?.verdict.kind).toBe("unknown");
  });

  it("marks what a connected account has already done today", async () => {
    const data = await getDailyCrafting(
      null,
      session(["account", "progression"]),
      deps(),
    );
    expect(data.rows.map((row) => [row.id, row.done])).toEqual([
      ["charged_quartz_crystal", true],
      ["lump_of_mithrillium", false],
    ]);
    expect(data.account).toMatchObject({
      connected: true,
      accountName: "Example.1234",
      doneKnown: true,
      doneCount: 1,
    });
  });

  it("warns instead of marking when the progression scope is missing", async () => {
    let accountCalls = 0;
    const data = await getDailyCrafting(
      null,
      session(["account"]),
      deps({
        accountDailyCrafting: async () => {
          accountCalls += 1;
          return [];
        },
      }),
    );
    expect(accountCalls).toBe(0);
    expect(data.account.doneKnown).toBe(false);
    expect(data.rows.every((row) => row.done === null)).toBe(true);
    expect(data.warnings.join(" ")).toContain("progression");
  });

  it("falls back to the usual list when the GW2 API is unreachable", async () => {
    const data = await getDailyCrafting(
      null,
      null,
      deps({
        dailyCraftingIds: async () => {
          throw new Error("upstream said no");
        },
      }),
    );
    expect(data.source).toBe("fallback");
    expect(data.rows).toHaveLength(5);
    expect(data.warnings.join(" ")).toContain("usual list");
    expect(data.warnings.join(" ")).not.toContain("upstream said no");
  });

  it("keeps the public list when the account lookup fails", async () => {
    const data = await getDailyCrafting(
      null,
      session(["account", "progression"]),
      deps({
        accountDailyCrafting: async () => {
          throw new Error("nope");
        },
      }),
    );
    expect(data.rows).toHaveLength(2);
    expect(data.account.doneKnown).toBe(false);
    expect(data.warnings.join(" ")).toContain("nothing is marked done");
  });

  it("enriches rows from the catalog: item, recipe, costs, downstream", async () => {
    const db = await freshSeededDb();
    await db.insert(schema.items).values([
      {
        id: 46742,
        name: "Lump of Mithrillium",
        type: "CraftingMaterial",
        rarity: "Ascended",
        tradable: false,
      },
      {
        id: 46738,
        name: "Deldrimor Steel Ingot",
        type: "CraftingMaterial",
        rarity: "Ascended",
        tradable: true,
      },
    ]);
    await db.insert(schema.recipes).values({
      id: 7301,
      type: "Refinement",
      outputItemId: 46742,
      outputCount: 1,
      minRating: 450,
      disciplines: ["Weaponsmith", "Armorsmith", "Huntsman"],
    });
    await db.insert(schema.recipeIngredients).values({
      recipeId: 7301,
      position: 0,
      itemId: 19699,
      count: 50,
    });
    await db.insert(schema.pricesCurrent).values({
      itemId: 46738,
      buyPrice: 18000,
      buyQuantity: 100,
      sellPrice: 20000,
      sellQuantity: 50,
    });
    await db.insert(schema.computedCosts).values({
      itemId: 46742,
      recipeId: 7301,
      method: "craft",
      costToCraft: 15000,
      directBuy: null,
    });

    const data = await getDailyCrafting(
      db,
      session(["account", "progression"]),
      deps(),
    );
    const mithrillium = data.rows.find(
      (row) => row.id === "lump_of_mithrillium",
    );
    expect(mithrillium?.done).toBe(false);
    expect(mithrillium?.item).toMatchObject({
      itemId: 46742,
      tradable: false,
    });
    expect(mithrillium?.recipe).toMatchObject({
      minRating: 450,
      disciplines: ["Weaponsmith", "Armorsmith", "Huntsman"],
      ingredients: [{ name: "Iron Ore", count: 50 }],
    });
    expect(mithrillium?.costToCraft).toBe(15000);
    expect(mithrillium?.directBuy).toBeNull();
    expect(mithrillium?.verdict.kind).toBe("account-bound");
    expect(mithrillium?.usedFor).toMatchObject({
      name: "Deldrimor Steel Ingot",
      sellPrice: 20000,
    });
    // Account-bound: opportunity cost is a dash (null), profit still
    // shows as the downstream sell value.
    expect(mithrillium?.economics).toEqual({
      accountBound: true,
      opportunityCostCopper: null,
      profitCopper: 20000,
    });
  });
});
