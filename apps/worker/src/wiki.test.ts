import {
  containerContents,
  containerDrops,
  forgeIngredients,
  forgeRecipes,
  items,
  salvageEntries,
  vendorOffers,
} from "@gw2-tools/db";
import { describe, expect, it } from "vitest";

import containerFixture from "./fixtures/wiki-container.json";
import forgeFixture from "./fixtures/wiki-forge.json";
import vendorFixture from "./fixtures/wiki-vendor.json";
import { currencySlugByWikiName, syncWiki } from "./jobs/wiki.js";
import {
  fakeContext,
  fakeWiki,
  freshDb,
  seedCurrencies,
} from "./test-utils.js";
import { WikiSmwClient, type WikiAskEntry } from "./wiki/client.js";
import {
  parseContainerDrops,
  parseForgeRecipes,
  parseVendorOffers,
} from "./wiki/parser.js";

function entries(fixture: {
  query: { results: Record<string, unknown> };
}): WikiAskEntry[] {
  return Object.values(fixture.query.results) as WikiAskEntry[];
}

describe("wiki parser fixtures", () => {
  it("parses forge recipes incl. (xN) outputs, rejects zero counts", () => {
    const { rows, invalid } = parseForgeRecipes(entries(forgeFixture));
    expect(rows).toHaveLength(3);
    const clover = rows.find(
      (row) => row.outputName === "Mystic Clover" && row.outputCount === 1,
    );
    expect(clover?.ingredients).toContainEqual({
      name: "Philosopher's Stone",
      count: 6,
    });
    const gift = rows.find((row) => row.outputName === "Gift of Might");
    expect(gift?.ingredients).toContainEqual({
      name: "Vicious Fang",
      count: 250,
    });
    expect(
      rows.find(
        (row) => row.outputName === "Mystic Clover" && row.outputCount === 10,
      ),
    ).toBeDefined();
    expect(invalid).toHaveLength(1);
  });

  it("parses vendor offers, rejects multi-currency costs", () => {
    const { rows, invalid } = parseVendorOffers(entries(vendorFixture));
    expect(rows).toHaveLength(2);
    expect(
      rows.find((row) => row.itemName === "Gift of Craftsmanship"),
    ).toMatchObject({
      vendorName: "Ash Legion Provisioner",
      costAmount: 50,
      costCurrencyName: "Provisioner Token",
      quantity: 1,
    });
    expect(rows.find((row) => row.itemName === "Obsidian Shard")).toMatchObject(
      {
        costAmount: 3,
        costCurrencyName: "Laurel",
        quantity: 3,
      },
    );
    expect(invalid).toHaveLength(1);
    expect(invalid[0]?.reason).toMatch(/multi-currency/);
  });

  it("parses container drops with bounds on average count", () => {
    const { rows, invalid } = parseContainerDrops(entries(containerFixture));
    expect(rows).toHaveLength(2);
    expect(
      rows.find((row) => row.dropName === "Vial of Powerful Blood"),
    ).toMatchObject({
      dropName: "Vial of Powerful Blood",
      averageCount: 0.42,
      sampleSize: null,
    });
    expect(invalid).toHaveLength(1);
  });
});

describe("WikiSmwClient", () => {
  it("paginates, sends identifying UA and maxlag", async () => {
    const urls: string[] = [];
    const userAgents: (string | null)[] = [];
    let call = 0;
    const fetchFn = (async (url: URL, init: RequestInit) => {
      urls.push(url.toString());
      userAgents.push(new Headers(init.headers).get("user-agent"));
      call++;
      const body =
        call === 1
          ? {
              query: {
                results: {
                  "A#r1": { fulltext: "A#r1", printouts: {} },
                },
              },
              "query-continue-offset": 1,
            }
          : {
              query: {
                results: {
                  "B#r1": { fulltext: "B#r1", printouts: {} },
                },
              },
            };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const client = new WikiSmwClient({
      fetchFn,
      minIntervalMs: 0,
      sleep: async () => {},
    });
    const progress: { pages: number; rows: number; pageSize: number }[] = [];
    const result = await client.askAll(
      "[[Has context::Recipe]]|?Has ingredient",
      (update) => progress.push(update),
    );
    expect(result.map((entry) => entry.fulltext)).toEqual(["A#r1", "B#r1"]);
    expect(progress).toEqual([
      { pages: 1, rows: 1, pageSize: 100 },
      { pages: 2, rows: 2, pageSize: 100 },
    ]);
    expect(urls[0]).toContain("action=ask");
    expect(urls[0]).toContain("maxlag=5");
    expect(decodeURIComponent(urls[1] ?? "")).toContain("offset=1");
    expect(userAgents[0]).toContain("gw2-tools");
  });

  it("halves page size on 503 and retries same offset", async () => {
    const urls: string[] = [];
    let call = 0;
    const fetchFn = (async (url: URL) => {
      urls.push(decodeURIComponent(url.toString()));
      call++;
      // 5 retry attempts at limit=100 all 503, then limit=50 succeeds.
      if (call <= 5) return new Response("err", { status: 503 });
      return new Response(
        JSON.stringify({
          query: { results: { "A#r1": { fulltext: "A#r1", printouts: {} } } },
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    const client = new WikiSmwClient({
      fetchFn,
      minIntervalMs: 0,
      sleep: async () => {},
    });
    const result = await client.askAll("[[x]]");
    expect(result).toHaveLength(1);
    expect(urls[0]).toContain("limit=100");
    expect(urls.at(-1)).toContain("limit=50");
    expect(urls.at(-1)).toContain("offset=0");
  });

  it("accepts empty-array results (SMW no-match shape)", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ query: { results: [] } }), {
        status: 200,
      })) as typeof fetch;
    const client = new WikiSmwClient({
      fetchFn,
      minIntervalMs: 0,
      sleep: async () => {},
    });
    await expect(client.askAll("[[x]]")).resolves.toEqual([]);
  });

  it("throws on malformed responses instead of returning partial data", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ nope: true }), {
        status: 200,
      })) as typeof fetch;
    const client = new WikiSmwClient({
      fetchFn,
      minIntervalMs: 0,
      sleep: async () => {},
    });
    await expect(client.askAll("[[x]]")).rejects.toThrow(/validation/);
  });
});

const WIKI_ITEMS = [
  "Mystic Clover",
  "Obsidian Shard",
  "Mystic Coin",
  "Glob of Ectoplasm",
  "Philosopher's Stone",
  "Gift of Might",
  "Vicious Fang",
  "Armored Scale",
  "Vicious Claw",
  "Ancient Bone",
  "Gift of Craftsmanship",
  "Heavy Crafting Bag",
  "Vial of Powerful Blood",
];

async function wikiDb() {
  const db = await freshDb();
  await seedCurrencies(db);
  await db.insert(items).values(
    WIKI_ITEMS.map((name, i) => ({
      id: i + 1,
      name,
      type: "CraftingMaterial",
    })),
  );
  return db;
}

function wikiContext(db: Awaited<ReturnType<typeof wikiDb>>) {
  return fakeContext(db, {
    wiki: fakeWiki({
      "Mystic forge": entries(forgeFixture),
      "Has vendor": entries(vendorFixture),
      "Has drop rate": entries(containerFixture),
    }),
  });
}

const TEST_MIN = { forge: 1, vendor: 1, container: 1 };

describe("sync-wiki", () => {
  it("logs progress phases so a long run is not silent", async () => {
    const db = await wikiDb();
    const logs: {
      message: string;
      fields?: Record<string, unknown> | undefined;
    }[] = [];
    const ctx = fakeContext(db, {
      wiki: {
        askAll: async (query, onProgress) => {
          // Simulate a long paginated fetch: progress every page,
          // job should throttle to every 10 pages.
          for (let pages = 1; pages <= 25; pages++) {
            onProgress?.({ pages, rows: pages * 100, pageSize: 100 });
          }
          if (query.includes("Mystic forge")) return entries(forgeFixture);
          if (query.includes("Has vendor")) return entries(vendorFixture);
          return entries(containerFixture);
        },
      },
      log: (message, fields) => logs.push({ message, fields }),
    });
    await syncWiki(ctx, { wikiMinCounts: TEST_MIN });
    const phases = logs.map((entry) => entry.fields?.phase);
    expect(phases[0]).toBe("start");
    expect(phases).toContain("dataset-start");
    expect(phases).toContain("dataset-fetched");
    expect(phases).toContain("parsed");
    expect(phases).toContain("dataset-resolved");
    expect(phases).toContain("checks");
    expect(phases.at(-2)).toBe("write-start");
    expect(phases.at(-1)).toBe("write-complete");
    // Throttled: 25 pages per query logs at page 10 and 20 only.
    // Vendor is 27 partitioned queries, forge/container one each.
    const pageLogs = logs.filter(
      (entry) => entry.fields?.phase === "dataset-progress",
    );
    expect(pageLogs).toHaveLength(58);
    expect(pageLogs[0]?.fields).toMatchObject({
      job: "sync-wiki",
      dataset: "forge",
      pages: 10,
      rows: 1000,
    });
    expect(logs.every((entry) => entry.fields?.job === "sync-wiki")).toBe(true);
  });

  it("resolves names, replaces wiki rows, reports unresolved", async () => {
    const db = await wikiDb();
    const ctx = wikiContext(db);
    const result = await syncWiki(ctx, { wikiMinCounts: TEST_MIN });
    // Forge 3 + vendor 2 + container 1 (Glob of Ectoplasm drop resolves,
    // Vial of Powerful Blood resolves => 2 container rows).
    expect(result.rowsProcessed).toBe(3 + 2 + 2 + 2); // + wiki-fallback contents
    expect(await db.select().from(forgeRecipes)).toHaveLength(3);
    expect(await db.select().from(forgeIngredients)).toHaveLength(4 + 4 + 2);
    const offers = await db.select().from(vendorOffers);
    expect(offers).toHaveLength(2);
    expect(offers[0]).toMatchObject({
      currencyId: "provisioner-token",
      costAmount: 50,
      source: "wiki",
    });
    expect(await db.select().from(containerDrops)).toHaveLength(2);

    // Idempotent re-run replaces rather than duplicates.
    await syncWiki(ctx, { wikiMinCounts: TEST_MIN });
    expect(await db.select().from(forgeRecipes)).toHaveLength(3);
    expect(await db.select().from(vendorOffers)).toHaveLength(2);
  });

  it("skips rows whose names do not resolve", async () => {
    const db = await wikiDb();
    const ctx = fakeContext(db, {
      wiki: fakeWiki({
        "Mystic forge": [
          {
            fulltext: "Nonexistent Item#recipe1",
            printouts: {
              "Has ingredient": [[1, { fulltext: "Mystic Coin" }]],
            },
          },
          ...entries(forgeFixture),
        ],
        "Has vendor": entries(vendorFixture),
        "Has drop rate": entries(containerFixture),
      }),
    });
    const result = await syncWiki(ctx, { wikiMinCounts: TEST_MIN });
    const forgeDetails = result.details.forge as {
      unresolved: string[];
      resolved: number;
    };
    expect(forgeDetails.resolved).toBe(3);
    expect(forgeDetails.unresolved).toContain("Nonexistent Item");
  });

  it("diff alarm aborts and keeps old data on >50% change", async () => {
    const db = await wikiDb();
    await syncWiki(wikiContext(db), { wikiMinCounts: TEST_MIN });
    expect(await db.select().from(forgeRecipes)).toHaveLength(3);

    // Wiki suddenly returns a single forge recipe (3 -> 1 is >50%).
    const shrunk = fakeContext(db, {
      wiki: fakeWiki({
        "Mystic forge": entries(forgeFixture).filter(
          (entry) => entry.fulltext === "Mystic Clover#recipe1",
        ),
        "Has vendor": entries(vendorFixture),
        "Has drop rate": entries(containerFixture),
      }),
    });
    await expect(syncWiki(shrunk, { wikiMinCounts: TEST_MIN })).rejects.toThrow(
      />50%/,
    );
    expect(await db.select().from(forgeRecipes)).toHaveLength(3);
  });

  it("minimum count abort keeps old data; curated rows survive", async () => {
    const db = await wikiDb();
    // A curated (non-wiki) vendor offer must never be replaced.
    await db.insert(vendorOffers).values({
      itemId: 1,
      vendorName: "Curated Vendor",
      currencyId: "karma",
      costAmount: 100,
      source: "curated",
    });
    // Curated yield rows must survive wiki sync untouched.
    await db.insert(containerDrops).values({
      containerItemId: 12,
      dropItemId: 13,
      averageCount: 0.5,
      sampleSize: 2000,
      source: "curated-2026",
      observedAt: new Date("2026-07-01T00:00:00.000Z"),
    });
    await db.insert(salvageEntries).values({
      itemType: "Armor",
      rarity: "Rare",
      resultItemId: 13,
      averageCount: 0.9,
      sampleSize: 1000,
      source: "curated-2026",
    });
    await syncWiki(wikiContext(db), { wikiMinCounts: TEST_MIN });
    expect(await db.select().from(vendorOffers)).toHaveLength(3);
    const drops = await db.select().from(containerDrops);
    expect(drops.filter((row) => row.source === "curated-2026")).toHaveLength(
      1,
    );
    expect(
      drops
        .filter((row) => row.source === "wiki")
        .every((row) => row.method?.includes("GFDL")),
    ).toBe(true);
    expect(await db.select().from(salvageEntries)).toHaveLength(1);

    const empty = fakeContext(db, { wiki: fakeWiki({}) });
    await expect(syncWiki(empty, { wikiMinCounts: TEST_MIN })).rejects.toThrow(
      /below minimum/,
    );
    expect(await db.select().from(vendorOffers)).toHaveLength(3);
    expect(await db.select().from(forgeRecipes)).toHaveLength(3);
  });

  it("gw2treasures primary for forge/contents, wiki fallback uncovered", async () => {
    const db = await wikiDb();
    const ctx = fakeContext(db, {
      wiki: fakeWiki({
        "Mystic forge": entries(forgeFixture),
        "Has vendor": entries(vendorFixture),
        "Has drop rate": entries(containerFixture),
      }),
      treasures: {
        mysticForgeItemIds: async () => [1],
        containerItemIds: async () => [12],
        mysticForgeRecipes: async () => [
          {
            outputItemId: 1,
            outputQuantity: 1,
            ingredients: [{ itemId: 3, quantity: 1 }],
          },
        ],
        containerContents: async () => ({
          items: [
            {
              id: 12,
              contents: [
                {
                  type: "Item" as const,
                  id: 13,
                  quantity: 2,
                  chance: "Chance",
                },
                { type: "Currency" as const, id: 2, min: 10, max: 20 },
              ],
            },
          ],
          missingIds: [],
        }),
      },
    });
    const result = await syncWiki(ctx, { wikiMinCounts: TEST_MIN });
    const forge = await db.select().from(forgeRecipes);
    // Treasures recipe for Mystic Clover replaces its 2 wiki recipes;
    // Gift of Might wiki recipe remains as fallback.
    expect(forge).toHaveLength(2);
    expect(forge.map((row) => row.source).sort()).toEqual([
      "gw2treasures",
      "wiki",
    ]);
    const contents = await db.select().from(containerContents);
    expect(contents).toHaveLength(2);
    expect(contents.every((row) => row.source === "gw2treasures")).toBe(true);
    expect(contents.find((row) => row.currencyId === "karma")).toMatchObject({
      quantityMin: 10,
      quantityMax: 20,
    });
    expect(result.details.treasures).toMatchObject({ configured: true });
  });

  it("treasures failure falls back to wiki", async () => {
    const db = await wikiDb();
    const ctx = fakeContext(db, {
      wiki: fakeWiki({
        "Mystic forge": entries(forgeFixture),
        "Has vendor": entries(vendorFixture),
        "Has drop rate": entries(containerFixture),
      }),
      treasures: {
        mysticForgeItemIds: async () => {
          throw new Error("boom");
        },
        containerItemIds: async () => [],
        mysticForgeRecipes: async () => [],
        containerContents: async () => ({ items: [], missingIds: [] }),
      },
    });
    const result = await syncWiki(ctx, { wikiMinCounts: TEST_MIN });
    expect(await db.select().from(forgeRecipes)).toHaveLength(3);
    expect(result.details.treasures).toMatchObject({ fallback: "wiki" });
  });
});

describe("currencySlugByWikiName", () => {
  it("resolves wiki cost names to currency slugs", () => {
    const byName = currencySlugByWikiName([
      { id: "coin", name: "Coin" },
      { id: "laurel", name: "Laurel" },
      { id: "wvw-skirmish-ticket", name: "WvW Skirmish Claim Ticket" },
      { id: "gaeting-crystal", name: "Gaeting Crystal" },
      { id: "ascended-shards-of-glory", name: "Ascended Shards of Glory" },
    ]);
    // Exact API/wiki name, preserved-slug spelling, and plurals.
    expect(byName.get("gaeting crystal")).toBe("gaeting-crystal");
    expect(byName.get("wvw skirmish claim ticket")).toBe("wvw-skirmish-ticket");
    expect(byName.get("wvw skirmish ticket")).toBe("wvw-skirmish-ticket");
    expect(byName.get("laurels")).toBe("laurel");
    expect(byName.get("coins")).toBe("coin");
    expect(byName.get("ascended shard of glory")).toBeUndefined();
    expect(byName.get("ascended shards of glory")).toBe(
      "ascended-shards-of-glory",
    );
  });
});
