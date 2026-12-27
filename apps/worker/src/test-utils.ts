import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import type { Db } from "@gw2-tools/db";
import * as schema from "@gw2-tools/db";
import type {
  Gw2Currency,
  Gw2Exchange,
  Gw2Item,
  Gw2Price,
  Gw2Recipe,
} from "@gw2-tools/gw2-api";
import { drizzle } from "drizzle-orm/pglite";

import type { Gw2ApiLike, JobContext, WikiLike } from "./context.js";
import type { LockProvider } from "./runner.js";

/** Fresh pglite DB with the real packages/db migrations applied. */
export async function freshDb(): Promise<Db> {
  // pg_trgm: migration 0001 creates the extension + trigram index.
  const client = new PGlite({ extensions: { pg_trgm } });
  const dir = fileURLToPath(
    new URL("../../../packages/db/migrations/", import.meta.url),
  );
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sqlText = readFileSync(join(dir, file), "utf8");
    for (const stmt of sqlText.split("--> statement-breakpoint")) {
      if (stmt.trim()) await client.exec(stmt);
    }
  }
  // PgliteDatabase and NodePgDatabase share the query-builder surface
  // the jobs use; the cast bridges their session types for tests.
  return drizzle(client, { schema }) as unknown as Db;
}

export async function seedCurrencies(db: Db): Promise<void> {
  await db
    .insert(schema.currencies)
    .values([
      { id: "coin", name: "Coin" },
      { id: "karma", name: "Karma" },
      { id: "laurel", name: "Laurel" },
      { id: "gem", name: "Gem" },
      { id: "spirit-shard", name: "Spirit Shard" },
      { id: "provisioner-token", name: "Provisioner Token" },
    ])
    .onConflictDoNothing();
}

export function fakeItem(id: number, name = `Item ${id}`): Gw2Item {
  return {
    id,
    name,
    chat_link: `[&Ag${id}]`,
    type: "CraftingMaterial",
    rarity: "Fine",
    level: 0,
    vendor_value: 10,
    flags: [],
    game_types: ["Activity"],
    restrictions: [],
  } as Gw2Item;
}

export function fakeRecipe(
  id: number,
  outputItemId: number,
  ingredients: Gw2Recipe["ingredients"],
): Gw2Recipe {
  return {
    id,
    chat_link: `[&AQ${id}]`,
    type: "Refinement",
    disciplines: ["Weaponsmith"],
    flags: [],
    min_rating: 0,
    output_item_id: outputItemId,
    output_item_count: 1,
    time_to_craft_ms: 1000,
    ingredients,
  } as Gw2Recipe;
}

export function fakeCurrency(
  id: number,
  name: string,
  icon?: string,
): Gw2Currency {
  return {
    id,
    name,
    description: "",
    order: id,
    ...(icon !== undefined ? { icon } : {}),
  } as Gw2Currency;
}

export function fakePrice(
  id: number,
  buys: { quantity: number; unit_price: number },
  sells: { quantity: number; unit_price: number },
): Gw2Price {
  return { id, whitelisted: true, buys, sells } as Gw2Price;
}

/** Fake GW2 API; every method defaults to an empty/neutral response. */
export function fakeApi(overrides: Partial<Gw2ApiLike> = {}): Gw2ApiLike {
  return {
    build: async () => ({ id: 1000 }),
    itemIds: async () => [],
    items: bulk<Gw2Item>([]),
    recipeIds: async () => [],
    recipes: bulk<Gw2Recipe>([]),
    priceIds: async () => [],
    prices: bulk<Gw2Price>([]),
    currencyIds: async () => [],
    currencies: bulk<Gw2Currency>([]),
    coinsToGems: async (): Promise<Gw2Exchange> => ({
      coins_per_gem: 300,
      quantity: 3333,
    }),
    gemsToCoins: async (): Promise<Gw2Exchange> => ({
      coins_per_gem: 200,
      quantity: 160_000,
    }),
    ...overrides,
  };
}

export function bulk<T extends { id: number }>(all: T[]) {
  return async (ids: readonly number[]) => ({
    items: all.filter((entry) => ids.includes(entry.id)),
    missingIds: ids.filter((id) => !all.some((entry) => entry.id === id)),
  });
}

export function fakeWiki(byQueryFragment: Record<string, unknown[]>): WikiLike {
  return {
    askAll: async (query: string, onProgress) => {
      for (const [fragment, entries] of Object.entries(byQueryFragment)) {
        if (query.includes(fragment)) {
          onProgress?.({ pages: 1, rows: entries.length, pageSize: 100 });
          return entries;
        }
      }
      onProgress?.({ pages: 1, rows: 0, pageSize: 100 });
      return [];
    },
  };
}

/** Lock that always grants (single-process tests). */
export const grantingLock: LockProvider = {
  acquire: async () => async () => {},
};

/** Lock that never grants (overlap tests). */
export const denyingLock: LockProvider = {
  acquire: async () => null,
};

export function fakeContext(
  db: Db,
  overrides: Partial<JobContext> = {},
): JobContext {
  return {
    db,
    api: fakeApi(),
    wiki: fakeWiki({}),
    treasures: null,
    now: () => new Date("2026-12-20T12:34:56.000Z"),
    log: () => {},
    ...overrides,
  };
}
