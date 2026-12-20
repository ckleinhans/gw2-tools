import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it } from "vitest";
import * as schema from "./schema.js";

async function freshDb() {
  // pg_trgm: migration 0001 creates the extension + trigram index.
  const client = new PGlite({ extensions: { pg_trgm } });
  const dir = fileURLToPath(new URL("../migrations/", import.meta.url));
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sqlText = readFileSync(join(dir, file), "utf8");
    for (const stmt of sqlText.split("--> statement-breakpoint")) {
      if (stmt.trim()) await client.exec(stmt);
    }
  }
  return drizzle(client, { schema });
}

describe("schema migration (pglite)", () => {
  it("applies migration and round-trips core tables", async () => {
    const db = await freshDb();
    await db.insert(schema.currencies).values({ id: "karma", name: "Karma" });
    await db.insert(schema.items).values([
      { id: 1, name: "Iron Ore", type: "CraftingMaterial", tradable: true },
      { id: 2, name: "Iron Ingot", type: "CraftingMaterial", tradable: true },
    ]);
    await db
      .insert(schema.recipes)
      .values({ id: 10, type: "Refinement", outputItemId: 2 });
    await db.insert(schema.recipeIngredients).values([
      { recipeId: 10, position: 0, itemId: 1, count: 3 },
      { recipeId: 10, position: 1, currencyId: "karma", count: 10 },
    ]);
    await db
      .insert(schema.pricesCurrent)
      .values({ itemId: 1, buyPrice: 100, sellPrice: 120 });
    const rows = await db.select().from(schema.pricesCurrent);
    expect(rows[0]?.sellPrice).toBe(120);
  });

  it("rejects negative prices and orphan ingredients", async () => {
    const db = await freshDb();
    await db.insert(schema.items).values({ id: 1, name: "X", type: "T" });
    await expect(
      db.insert(schema.pricesCurrent).values({ itemId: 1, buyPrice: -5 }),
    ).rejects.toThrow();
    await expect(
      db
        .insert(schema.recipeIngredients)
        .values({ recipeId: 999, position: 0, itemId: 1, count: 1 }),
    ).rejects.toThrow();
  });

  it("trigram index supports substring + similarity item search", async () => {
    const db = await freshDb();
    await db.insert(schema.items).values([
      { id: 1, name: "Iron Ore", type: "CraftingMaterial" },
      { id: 2, name: "Copper Ore", type: "CraftingMaterial" },
      { id: 3, name: "Iron Ingot", type: "CraftingMaterial" },
    ]);
    const rows = await db.execute<{ name: string }>(sql`
      select name from items
      where lower(name) like ${"%iron%"} or lower(name) % ${"iron"}
      order by similarity(lower(name), ${"iron"}) desc, id asc
    `);
    expect(rows.rows.map((r) => r.name)).toEqual(["Iron Ore", "Iron Ingot"]);
  });

  it("seed inserts are idempotent", async () => {
    const db = await freshDb();
    for (let i = 0; i < 2; i++) {
      await db
        .insert(schema.currencies)
        .values({ id: "coin", name: "Coin" })
        .onConflictDoNothing();
      await db
        .insert(schema.appState)
        .values({ key: "schema_version", value: 1 })
        .onConflictDoNothing();
    }
    expect(await db.select().from(schema.currencies)).toHaveLength(1);
  });
});
