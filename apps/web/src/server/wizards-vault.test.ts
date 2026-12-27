import { describe, expect, it, vi } from "vitest";

import {
  getWizardsVault,
  type WizardsVaultClient,
} from "@/server/wizards-vault";
import { freshSeededDb } from "@/test-utils";

const SEASON = {
  title: "Example Season",
  start: "2026-01-01T00:00:00Z",
  end: "2026-04-01T00:00:00Z",
  listings: [1, 2],
  objectives: [20, 21],
};

function fakeClient(
  overrides: Partial<WizardsVaultClient> = {},
): WizardsVaultClient {
  return {
    wizardsVault: vi.fn(async () => SEASON),
    wizardsVaultListings: vi.fn(async () => ({
      items: [
        // 10x Iron Ore (seeded sell price 120c) for 100 acclaim.
        {
          id: 1,
          item_id: 19699,
          item_count: 10,
          type: "Normal" as const,
          cost: 100,
        },
        // Seeded but untradable/unpriced: the account-bound shape.
        {
          id: 2,
          item_id: 999001,
          item_count: 1,
          type: "Featured" as const,
          cost: 500,
        },
      ],
      missingIds: [],
    })),
    wizardsVaultObjectives: vi.fn(async () => ({
      items: [
        { id: 20, title: "Daily", track: "PvE" as const, acclaim: 10 },
        { id: 21, title: "Weekly", track: "PvE" as const, acclaim: 50 },
      ],
      missingIds: [],
    })),
    items: vi.fn(async () => ({ items: [], missingIds: [] })),
    ...overrides,
  };
}

describe("getWizardsVault", () => {
  it("combines season listings with DB names and prices", async () => {
    const db = await freshSeededDb();
    const data = await getWizardsVault(db, {
      client: fakeClient(),
      now: () => Date.parse("2026-02-01T00:00:00Z"),
    });

    expect(data.apiAvailable).toBe(true);
    expect(data.pricesAvailable).toBe(true);
    expect(data.season?.title).toBe("Example Season");
    expect(data.fetchedAt).toBe("2026-02-01T00:00:00.000Z");
    expect(data.objectives).toEqual([
      { track: "PvE", count: 2, acclaimRewards: [10, 50] },
    ]);

    // Iron Ore lists at 119c, nets 101c after fees; 10 units for 100
    // acclaim is 10.1c per acclaim and ranks first.
    expect(data.rows[0]).toMatchObject({
      itemName: "Iron Ore",
      rank: 1,
      netValue: 1_010,
    });
    expect(data.rows[0]?.copperPerAcclaim).toBeCloseTo(10.1, 10);
    // The unpriced reward keeps its name and carries no rank.
    expect(data.rows[1]).toMatchObject({ rank: null, netValue: null });
    expect(data.rows[1]?.itemName).toContain("Relic");
  });

  it("values curated rewards from the wallet laurel/gem rates", async () => {
    // Seeded fixture: laurel = 202c, gem = 200c (see currencies.test).
    const db = await freshSeededDb();
    const client = fakeClient({
      wizardsVaultListings: vi.fn(async () => ({
        items: [
          {
            id: 1,
            item_id: 100878,
            item_count: 1,
            type: "Normal" as const,
            cost: 100,
          },
          {
            id: 2,
            item_id: 68314,
            item_count: 1,
            type: "Normal" as const,
            cost: 50,
          },
          {
            id: 3,
            item_id: 19980,
            item_count: 1,
            type: "Normal" as const,
            cost: 100,
          },
        ],
        missingIds: [],
      })),
    });
    const data = await getWizardsVault(db, { client });
    // Key 125*200=25,000c/100, coins 10,000/100, laurel 202/50.
    expect(
      data.rows.map((row) => [row.itemId, row.rank, row.valueSource]),
    ).toEqual([
      [19980, 1, "gem-store"],
      [100878, 2, "face-value"],
      [68314, 3, "currency"],
    ]);
    expect(data.rows[0]).toMatchObject({
      netValue: 25_000,
      goldPer100Acclaim: 2.5,
    });
    expect(data.rows[2]?.netValue).toBe(202);
  });

  it("degrades to unpriced, API-named rows without a database", async () => {
    const client = fakeClient({
      items: vi.fn(async () => ({
        items: [
          {
            id: 19699,
            name: "Iron Ore",
            rarity: "Fine",
            icon: "https://render.guildwars2.com/file/iron-ore.png",
          },
        ] as never,
        missingIds: [999001],
      })),
    });
    const data = await getWizardsVault(null, { client });

    expect(data.apiAvailable).toBe(true);
    expect(data.pricesAvailable).toBe(false);
    expect(data.rows).toHaveLength(2);
    expect(data.rows.every((row) => row.rank === null)).toBe(true);
    expect(data.rows.map((row) => row.itemName)).toContain("Iron Ore");
    // Unknown to both DB and API: an honest placeholder, not a guess.
    expect(data.rows.map((row) => row.itemName)).toContain("Item 999001");
  });

  it("reports the API as unavailable instead of throwing", async () => {
    const client = fakeClient({
      wizardsVault: vi.fn(async () => {
        throw new Error("upstream down");
      }),
    });
    const data = await getWizardsVault(null, { client });

    expect(data).toMatchObject({
      season: null,
      rows: [],
      objectives: [],
      apiAvailable: false,
      pricesAvailable: false,
    });
  });

  it("keeps the reward table when only objectives fail", async () => {
    const db = await freshSeededDb();
    const client = fakeClient({
      wizardsVaultObjectives: vi.fn(async () => {
        throw new Error("objectives down");
      }),
    });
    const data = await getWizardsVault(db, { client });

    expect(data.apiAvailable).toBe(true);
    expect(data.rows).toHaveLength(2);
    expect(data.objectives).toEqual([]);
  });
});
