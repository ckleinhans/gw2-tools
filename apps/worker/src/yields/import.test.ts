import { containerDrops, items, salvageEntries } from "@gw2-tools/db";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { freshDb, seedCurrencies } from "../test-utils.js";
import { importCuratedYields, parseCuratedYieldFile } from "./import.js";

const NOW = new Date("2026-12-21T00:00:00.000Z");

async function seededDb() {
  const db = await freshDb();
  await seedCurrencies(db);
  await db.insert(items).values([
    { id: 10, name: "Test Bag", type: "Container" },
    { id: 2, name: "Iron Ore", type: "CraftingMaterial" },
    { id: 20, name: "Test Kit", type: "SalvageKit" },
    { id: 12, name: "Glob of Ectoplasm", type: "CraftingMaterial" },
  ]);
  return db;
}

const file = parseCuratedYieldFile(
  JSON.stringify({
    source: "curated-2026",
    observedAt: "2026-07-01",
    containerDrops: [
      {
        containerName: "Test Bag",
        dropName: "Iron Ore",
        averageCount: 0.5,
        sampleSize: 2000,
      },
      {
        containerItemId: 10,
        currencyId: "karma",
        averageCount: 10,
        sampleSize: 2000,
      },
    ],
    salvageEntries: [
      {
        itemType: "Armor",
        rarity: "Rare",
        kitName: "Test Kit",
        resultName: "Glob of Ectoplasm",
        averageCount: 0.9,
        sampleSize: 1000,
      },
    ],
  }),
  "yields.json",
);

describe("curated yield import", () => {
  it("imports, then re-imports idempotently replacing only its source", async () => {
    const db = await seededDb();
    await db.insert(containerDrops).values({
      containerItemId: 10,
      dropItemId: 2,
      averageCount: 0.4,
      sampleSize: 100,
      source: "wiki",
    });

    const first = await importCuratedYields(db, file, { now: NOW });
    expect(first).toMatchObject({
      source: "curated-2026",
      containerDrops: 2,
      salvageEntries: 1,
      replacedContainerDrops: 0,
    });
    const second = await importCuratedYields(db, file, { now: NOW });
    expect(second.replacedContainerDrops).toBe(2);
    expect(second.replacedSalvageEntries).toBe(1);

    const drops = await db.select().from(containerDrops);
    // Wiki row survives; curated rows are not duplicated.
    expect(drops).toHaveLength(3);
    expect(drops.filter((row) => row.source === "wiki")).toHaveLength(1);
    const curated = drops.find(
      (row) => row.dropItemId === 2 && row.source !== "wiki",
    )!;
    expect(curated.observedAt?.toISOString()).toBe("2026-07-01T00:00:00.000Z");
    expect(await db.select().from(salvageEntries)).toHaveLength(1);
  });

  it("dry-run validates and counts without writing", async () => {
    const db = await seededDb();
    const result = await importCuratedYields(db, file, {
      dryRun: true,
      now: NOW,
    });
    expect(result.dryRun).toBe(true);
    expect(result.containerDrops).toBe(2);
    expect(await db.select().from(containerDrops)).toHaveLength(0);
  });

  it("aborts on unknown items and writes nothing", async () => {
    const db = await seededDb();
    const bad = parseCuratedYieldFile(
      JSON.stringify({
        source: "curated-2026",
        containerDrops: [
          {
            containerItemId: 10,
            dropItemId: 999999,
            averageCount: 1,
            sampleSize: 10,
          },
        ],
      }),
      "yields.json",
    );
    await expect(importCuratedYields(db, bad)).rejects.toThrow(
      /unknown item id 999999/,
    );
    expect(await db.select().from(containerDrops)).toHaveLength(0);
  });

  it("rejects reserved sources and duplicate observations", async () => {
    expect(() =>
      parseCuratedYieldFile(
        JSON.stringify({ source: "wiki", containerDrops: [] }),
        "yields.json",
      ),
    ).toThrow(/managed source/);

    const db = await seededDb();
    const duplicate = parseCuratedYieldFile(
      JSON.stringify({
        source: "curated-2026",
        containerDrops: [
          { containerItemId: 10, dropItemId: 2, averageCount: 1 },
          { containerItemId: 10, dropItemId: 2, averageCount: 2 },
        ],
      }),
      "yields.json",
    );
    await expect(importCuratedYields(db, duplicate)).rejects.toThrow(
      /duplicate observation/,
    );
  });

  it("parses the CSV shape", async () => {
    const csv = [
      "kind,source,container_item_id,drop_name,currency_id,item_type,rarity,kit_item_id,result_item_id,average_count,sample_size,observed_at,method",
      "container,curated-2026,10,Iron Ore,,,,,,0.5,2000,2026-07-01,manual count",
      "salvage,curated-2026,,,,Armor,Rare,20,12,0.9,1000,2026-07-01,manual count",
    ].join("\n");
    const parsed = parseCuratedYieldFile(csv, "yields.csv");
    expect(parsed.source).toBe("curated-2026");
    expect(parsed.containerDrops).toHaveLength(1);
    expect(parsed.salvageEntries).toHaveLength(1);

    const db = await seededDb();
    const result = await importCuratedYields(db, parsed, { now: NOW });
    expect(result.containerDrops).toBe(1);
    expect(result.salvageEntries).toBe(1);
    const rows = await db
      .select()
      .from(containerDrops)
      .where(eq(containerDrops.source, "curated-2026"));
    expect(rows[0]?.method).toBe("manual count");
  });
});
