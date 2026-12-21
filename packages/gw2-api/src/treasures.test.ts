import { describe, expect, it, vi } from "vitest";

import { fakeClock, jsonResponse } from "./test-utils.js";
import {
  createTreasuresClientFromEnv,
  Gw2TreasuresClient,
  Gw2TreasuresHttpError,
  Gw2TreasuresValidationError,
  isTreasuresConfigured,
  MAX_TREASURES_IDS_PER_REQUEST,
  normalizeForgeRecipe,
} from "./treasures.js";

const API_KEY = "test-app-key-not-a-real-secret";

function clientWith(fetchImpl: typeof fetch): Gw2TreasuresClient {
  const clock = fakeClock();
  return new Gw2TreasuresClient({
    apiKey: API_KEY,
    fetch: fetchImpl,
    sleep: clock.sleep,
    random: () => 0,
  });
}

describe("treasures configuration", () => {
  it("is off when the env var is unset or blank", () => {
    expect(isTreasuresConfigured({})).toBe(false);
    expect(isTreasuresConfigured({ GW2TREASURES_API_KEY: "  " })).toBe(false);
    expect(createTreasuresClientFromEnv({})).toBeNull();
    expect(
      createTreasuresClientFromEnv({ GW2TREASURES_API_KEY: "" }),
    ).toBeNull();
  });

  it("builds a client when the env var is set", () => {
    const env = { GW2TREASURES_API_KEY: API_KEY };
    expect(isTreasuresConfigured(env)).toBe(true);
    expect(createTreasuresClientFromEnv(env)).toBeInstanceOf(
      Gw2TreasuresClient,
    );
  });

  it("rejects a blank key at construction", () => {
    expect(() => new Gw2TreasuresClient({ apiKey: " " })).toThrow(RangeError);
  });
});

describe("containerContents", () => {
  it("sends the key as a bearer header, never in the URL", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, [
        {
          id: 100,
          contents: [
            { type: "Item", id: 200, quantity: 3, chance: "Guaranteed" },
            { type: "Item", id: 201, quantity: 1, chance: "Chance" },
            { type: "Item", id: 202, quantity: 1, chance: "Choice" },
            { type: "Currency", id: 1, min: 10, max: 25 },
          ],
        },
      ]),
    );
    const client = clientWith(fetchImpl);

    const { items, missingIds } = await client.containerContents([100, 101]);

    expect(missingIds).toEqual([101]);
    expect(items).toHaveLength(1);
    expect(items[0]?.contents).toEqual([
      { type: "Item", id: 200, quantity: 3, chance: "Guaranteed" },
      { type: "Item", id: 201, quantity: 1, chance: "Chance" },
      { type: "Item", id: 202, quantity: 1, chance: "Choice" },
      { type: "Currency", id: 1, min: 10, max: 25 },
    ]);

    const [url, init] = vi.mocked(fetchImpl).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "https://api.gw2treasures.com/items/bulk/container-contents?ids=100%2C101",
    );
    expect(url).not.toContain(API_KEY);
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${API_KEY}`,
    });
  });

  it("chunks at 200 IDs per request and dedupes input", async () => {
    const ids = Array.from(
      { length: MAX_TREASURES_IDS_PER_REQUEST + 1 },
      (_, i) => i + 1,
    );
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const requested = (new URL(String(url)).searchParams.get("ids") ?? "")
        .split(",")
        .map(Number);
      return jsonResponse(
        200,
        requested.map((id) => ({ id, contents: [] })),
      );
    });
    const client = clientWith(fetchImpl);

    const { items, missingIds } = await client.containerContents([
      ...ids,
      1,
      2,
    ]);

    expect(items).toHaveLength(ids.length);
    expect(missingIds).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const chunkSizes = vi
      .mocked(fetchImpl)
      .mock.calls.map(
        ([url]) =>
          (new URL(String(url)).searchParams.get("ids") ?? "").split(",")
            .length,
      );
    expect(chunkSizes).toEqual([200, 1]);
  });

  it("treats a whole-chunk 404 as all missing", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(404, { text: "not found" }),
    );
    const client = clientWith(fetchImpl);

    await expect(client.containerContents([42])).resolves.toEqual({
      items: [],
      missingIds: [42],
    });
  });

  it("makes no request for an empty ID list", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, []));
    const client = clientWith(fetchImpl);

    await expect(client.containerContents([])).resolves.toEqual({
      items: [],
      missingIds: [],
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects invalid IDs before any request", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(200, []));
    const client = clientWith(fetchImpl);

    await expect(client.containerContents([0])).rejects.toThrow(RangeError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails validation on an undocumented chance value", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, [
        {
          id: 100,
          contents: [
            { type: "Item", id: 200, quantity: 1, chance: "Sometimes" },
          ],
        },
      ]),
    );
    const client = clientWith(fetchImpl);

    await expect(client.containerContents([100])).rejects.toBeInstanceOf(
      Gw2TreasuresValidationError,
    );
  });

  it("redacts the key from HTTP error messages", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(401, { text: `bad key ${API_KEY}` }),
    );
    const client = clientWith(fetchImpl);

    const error = await client
      .containerContents([100])
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Gw2TreasuresHttpError);
    expect((error as Error).message).not.toContain(API_KEY);
    expect((error as Error).message).toContain("[redacted]");
    expect(fetchImpl).toHaveBeenCalledTimes(1); // 4xx is never retried
  });

  it("retries 5xx and then succeeds", async () => {
    let calls = 0;
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      calls += 1;
      return calls === 1
        ? jsonResponse(503, { text: "busy" })
        : jsonResponse(200, [{ id: 100, contents: [] }]);
    });
    const client = clientWith(fetchImpl);

    const { items } = await client.containerContents([100]);
    expect(items).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("mysticForgeRecipes", () => {
  it("normalizes ingredient and output spellings", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, [
        {
          outputItemId: 300,
          outputQuantity: 1,
          ingredients: [
            { itemId: 301, quantity: 250 },
            { id: 302, count: 5 },
            { item: { id: 303 }, quantity: 1 },
          ],
        },
        {
          // Output omitted: defaults to the requested item.
          ingredients: [{ item_id: 304, amount: 10 }],
          min: 7,
          max: 40,
        },
        { note: "no ingredients here" },
      ]),
    );
    const client = clientWith(fetchImpl);

    const recipes = await client.mysticForgeRecipes(300);

    expect(recipes).toEqual([
      {
        outputItemId: 300,
        outputQuantity: 1,
        ingredients: [
          { itemId: 301, quantity: 250 },
          { itemId: 302, quantity: 5 },
          { itemId: 303, quantity: 1 },
        ],
      },
      {
        outputItemId: 300,
        outputMin: 7,
        outputMax: 40,
        ingredients: [{ itemId: 304, quantity: 10 }],
      },
    ]);
    const [url] = vi.mocked(fetchImpl).mock.calls[0] as [string];
    expect(url).toBe("https://api.gw2treasures.com/items/300/mystic-forge");
  });

  it("returns an empty list when the item has no forge recipe", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(404, { text: "not found" }),
    );
    const client = clientWith(fetchImpl);

    await expect(client.mysticForgeRecipes(999)).resolves.toEqual([]);
  });

  it("degrades to no recipes on an unrecognized shape", () => {
    expect(normalizeForgeRecipe({ whatever: true }, 300)).toBeNull();
    expect(
      normalizeForgeRecipe({ ingredients: [{ name: "Mystic Coin" }] }, 300),
    ).toBeNull();
  });
});

describe("item id filters", () => {
  it("enumerates mystic-forge and container-contents item ids", async () => {
    const urls: string[] = [];
    const client = clientWith(async (url) => {
      urls.push(String(url));
      return jsonResponse(200, [1, 2, 3]);
    });
    expect(await client.mysticForgeItemIds()).toEqual([1, 2, 3]);
    expect(await client.containerItemIds()).toEqual([1, 2, 3]);
    expect(urls[0]).toContain("/items?mystic-forge=true");
    expect(urls[1]).toContain("/items?container-contents=true");
  });

  it("returns an empty list when a filter matches nothing (404)", async () => {
    const client = clientWith(async () =>
      jsonResponse(404, { text: "not found" }),
    );
    await expect(client.mysticForgeItemIds()).resolves.toEqual([]);
    await expect(client.containerItemIds()).resolves.toEqual([]);
  });
});
