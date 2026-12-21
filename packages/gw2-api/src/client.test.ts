import { describe, expect, it, vi } from "vitest";

import { Gw2ApiClient } from "./client.js";
import { Gw2ValidationError } from "./errors.js";
import { fakeClock, jsonResponse } from "./test-utils.js";

function item(id: number): Record<string, unknown> {
  return {
    id,
    name: `Item ${id}`,
    chat_link: "[&AgEAAAA=]",
    type: "CraftingMaterial",
    rarity: "Basic",
    level: 0,
    vendor_value: 8,
    flags: [],
    game_types: ["Activity"],
    restrictions: [],
    // Unknown future field: must pass through, not fail validation.
    some_future_field: { nested: true },
  };
}

function clientWith(
  fetchImpl: typeof fetch,
  bulkConcurrency?: number,
): Gw2ApiClient {
  const clock = fakeClock();
  return new Gw2ApiClient({
    fetch: fetchImpl,
    rateLimiter: false,
    now: clock.now,
    sleep: clock.sleep,
    random: () => 0,
    ...(bulkConcurrency !== undefined ? { bulkConcurrency } : {}),
  });
}

/** Fetch mock answering bulk `ids=` requests with an item per known ID. */
function bulkFetch(knownIds: ReadonlySet<number>): typeof fetch {
  return vi.fn<typeof fetch>(async (url) => {
    const ids = (new URL(String(url)).searchParams.get("ids") ?? "")
      .split(",")
      .map(Number);
    const found = ids.filter((id) => knownIds.has(id));
    if (found.length === 0) {
      return jsonResponse(404, { text: "all ids provided are invalid" });
    }
    return jsonResponse(found.length < ids.length ? 206 : 200, found.map(item));
  });
}

describe("Gw2ApiClient bulk fetching", () => {
  it("chunks 450 IDs into 3 requests of at most 200", async () => {
    const ids = Array.from({ length: 450 }, (_, i) => i + 1);
    const fetchImpl = bulkFetch(new Set(ids));
    const client = clientWith(fetchImpl);

    const { items, missingIds } = await client.items(ids);
    expect(items).toHaveLength(450);
    expect(missingIds).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    const chunkSizes = vi
      .mocked(fetchImpl)
      .mock.calls.map(
        ([url]) =>
          (new URL(String(url)).searchParams.get("ids") ?? "").split(",")
            .length,
      );
    expect(chunkSizes).toEqual([200, 200, 50]);
  });

  it("overlaps chunk requests up to bulkConcurrency, preserving order", async () => {
    const ids = Array.from({ length: 1_000 }, (_, i) => i + 1); // 5 chunks
    let inFlight = 0;
    let maxInFlight = 0;
    const resolvers: (() => void)[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const chunkIds = (new URL(String(url)).searchParams.get("ids") ?? "")
        .split(",")
        .map(Number);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => resolvers.push(resolve));
      inFlight -= 1;
      return jsonResponse(200, chunkIds.map(item));
    });
    const client = clientWith(fetchImpl, 3);

    const pending = client.items(ids);
    // Let the workers start: exactly 3 requests in flight, no more.
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));
    expect(maxInFlight).toBe(3);

    // Complete chunks out of order (last-started first); freed slots
    // start the remaining chunks. Result order stays chunk order.
    let settled = false;
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    while (!settled) {
      resolvers.pop()?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const { items, missingIds } = await pending;
    expect(fetchImpl).toHaveBeenCalledTimes(5);
    expect(maxInFlight).toBe(3);
    expect(items.map((i) => i.id)).toEqual(ids);
    expect(missingIds).toEqual([]);
  });

  it("stops starting new chunks after a hard failure", async () => {
    const ids = Array.from({ length: 1_000 }, (_, i) => i + 1); // 5 chunks
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(400, { text: "bad request" }),
    );
    const client = clientWith(fetchImpl, 2);

    await expect(client.items(ids)).rejects.toThrow();
    // Only the two initially in-flight chunks were attempted.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("rejects a non-positive bulkConcurrency", () => {
    expect(() => clientWith(bulkFetch(new Set()), 0)).toThrow(RangeError);
    expect(() => clientWith(bulkFetch(new Set()), 1.5)).toThrow(RangeError);
  });

  it("treats 206 partial content as success and reports missing IDs", async () => {
    const client = clientWith(bulkFetch(new Set([1, 3])));

    const { items, missingIds } = await client.items([1, 2, 3, 4]);
    expect(items.map((i) => i.id)).toEqual([1, 3]);
    expect(missingIds).toEqual([2, 4]);
  });

  it("reports a whole unknown chunk (404) as missing, not an error", async () => {
    const client = clientWith(bulkFetch(new Set([1])));

    const { items, missingIds } = await client.items([1, 999_999]);
    expect(items.map((i) => i.id)).toEqual([1]);
    expect(missingIds).toEqual([999_999]);

    const only = await client.items([999_998, 999_999]);
    expect(only.items).toEqual([]);
    expect(only.missingIds).toEqual([999_998, 999_999]);
  });

  it("makes no request for an empty ID list and dedupes IDs", async () => {
    const fetchImpl = bulkFetch(new Set([1, 2]));
    const client = clientWith(fetchImpl);

    expect(await client.items([])).toEqual({ items: [], missingIds: [] });
    expect(fetchImpl).not.toHaveBeenCalled();

    const { items } = await client.items([1, 1, 2]);
    expect(items.map((i) => i.id)).toEqual([1, 2]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid IDs before any request", async () => {
    const fetchImpl = bulkFetch(new Set([1]));
    const client = clientWith(fetchImpl);

    await expect(client.items([0])).rejects.toBeInstanceOf(RangeError);
    await expect(client.items([1.5])).rejects.toBeInstanceOf(RangeError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("passes unknown fields through validation", async () => {
    const client = clientWith(bulkFetch(new Set([1])));

    const { items } = await client.items([1]);
    expect(items[0]).toMatchObject({ some_future_field: { nested: true } });
  });

  it("rejects payloads missing relied-on fields", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, [{ id: 1, name: "Broken" }]),
    );
    const client = clientWith(fetchImpl);

    const error = await client.items([1]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Gw2ValidationError);
    expect((error as Error).message).toContain("/v2/items");
  });
});

describe("Gw2ApiClient endpoints", () => {
  it("fetches build and ID lists", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const { pathname } = new URL(String(url));
      return pathname === "/v2/build"
        ? jsonResponse(200, { id: 12345 })
        : jsonResponse(200, [1, 2, 3]);
    });
    const client = clientWith(fetchImpl);

    expect(await client.build()).toEqual({ id: 12345 });
    expect(await client.itemIds()).toEqual([1, 2, 3]);
    expect(await client.recipeIds()).toEqual([1, 2, 3]);
    expect(await client.priceIds()).toEqual([1, 2, 3]);
    expect(await client.currencyIds()).toEqual([1, 2, 3]);

    const paths = vi
      .mocked(fetchImpl)
      .mock.calls.map(([url]) => new URL(String(url)).pathname);
    expect(paths).toEqual([
      "/v2/build",
      "/v2/items",
      "/v2/recipes",
      "/v2/commerce/prices",
      "/v2/currencies",
    ]);
  });

  it("fetches recipes, prices, listings, and currencies in bulk", async () => {
    const payloads: Record<string, unknown> = {
      "/v2/recipes": [
        {
          id: 1,
          chat_link: "[&CQEAAAA=]",
          type: "Refinement",
          disciplines: ["Weaponsmith"],
          flags: [],
          min_rating: 0,
          output_item_id: 2,
          output_item_count: 1,
          time_to_craft_ms: 1000,
          ingredients: [{ type: "Item", id: 3, count: 2 }],
        },
      ],
      "/v2/commerce/prices": [
        {
          id: 1,
          whitelisted: true,
          buys: { quantity: 10, unit_price: 100 },
          sells: { quantity: 5, unit_price: 120 },
        },
      ],
      "/v2/commerce/listings": [
        {
          id: 1,
          buys: [{ listings: 2, quantity: 10, unit_price: 100 }],
          sells: [{ listings: 1, quantity: 5, unit_price: 120 }],
        },
      ],
      "/v2/currencies": [
        {
          id: 1,
          name: "Coin",
          description: "The coin of the realm.",
          order: 1,
          icon: "https://example.invalid/coin.png",
        },
      ],
    };
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      jsonResponse(200, payloads[new URL(String(url)).pathname]),
    );
    const client = clientWith(fetchImpl);

    expect((await client.recipes([1])).items[0]?.output_item_id).toBe(2);
    expect((await client.prices([1])).items[0]?.sells.unit_price).toBe(120);
    expect((await client.listings([1])).items[0]?.buys[0]?.listings).toBe(2);
    expect((await client.currencies([1])).items[0]?.name).toBe("Coin");
  });

  it("normalizes legacy recipe ingredients served despite the pinned schema", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, [
        {
          id: 9917,
          chat_link: "[&CQkAAAA=]",
          type: "GuildDecoration",
          disciplines: ["Scribe"],
          flags: [],
          min_rating: 0,
          output_item_id: 2,
          output_item_count: 1,
          time_to_craft_ms: 1000,
          ingredients: [{ item_id: 3, count: 2 }],
          guild_ingredients: [{ upgrade_id: 279, count: 1 }],
        },
      ]),
    );
    const client = clientWith(fetchImpl);

    const recipe = (await client.recipes([9917])).items[0];
    expect(recipe?.ingredients).toEqual([
      expect.objectContaining({ type: "Item", id: 3, count: 2 }),
      expect.objectContaining({ type: "GuildUpgrade", id: 279, count: 1 }),
    ]);
  });

  it("quotes both exchange directions with the quantity parameter", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, { coins_per_gem: 2500, quantity: 4 }),
    );
    const client = clientWith(fetchImpl);

    expect(await client.coinsToGems(10_000)).toEqual({
      coins_per_gem: 2500,
      quantity: 4,
    });
    await client.gemsToCoins(100);

    const urls = vi
      .mocked(fetchImpl)
      .mock.calls.map(([url]) => new URL(String(url)));
    expect(urls[0]?.pathname).toBe("/v2/commerce/exchange/coins");
    expect(urls[0]?.searchParams.get("quantity")).toBe("10000");
    expect(urls[1]?.pathname).toBe("/v2/commerce/exchange/gems");
    expect(urls[1]?.searchParams.get("quantity")).toBe("100");

    await expect(client.coinsToGems(0)).rejects.toBeInstanceOf(RangeError);
  });
});

describe("Gw2ApiClient pagination", () => {
  it("sends page/page_size and reads pagination headers case-insensitively", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, [item(1)], {
        // Deliberately non-canonical casing; Headers normalises lookup.
        "x-pAgE-tOtAl": "42",
        "X-RESULT-TOTAL": "8400",
        "x-result-count": "1",
      }),
    );
    const client = clientWith(fetchImpl);

    const page = await client.itemsPage({ page: 2, pageSize: 50 });
    expect(page.items).toHaveLength(1);
    expect(page.page).toBe(2);
    expect(page.pageSize).toBe(50);
    expect(page.pageTotal).toBe(42);
    expect(page.resultTotal).toBe(8400);
    expect(page.resultCount).toBe(1);

    const url = new URL(String(vi.mocked(fetchImpl).mock.calls[0]?.[0]));
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.get("page_size")).toBe("50");
  });

  it("reports missing pagination headers as undefined", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, [item(1)]),
    );
    const client = clientWith(fetchImpl);

    const page = await client.itemsPage();
    expect(page.pageTotal).toBeUndefined();
    expect(page.resultTotal).toBeUndefined();
  });

  it("validates page options", async () => {
    const client = clientWith(vi.fn<typeof fetch>());
    await expect(client.itemsPage({ page: -1 })).rejects.toBeInstanceOf(
      RangeError,
    );
    await expect(client.itemsPage({ pageSize: 201 })).rejects.toBeInstanceOf(
      RangeError,
    );
  });
});
