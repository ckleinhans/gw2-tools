import { describe, expect, it, vi } from "vitest";

import { Gw2ApiClient } from "./client.js";
import { Gw2HttpError, Gw2ValidationError } from "./errors.js";
import { fakeClock, jsonResponse } from "./test-utils.js";

/**
 * Account endpoints (Component 9) against a mocked GW2 API. No live
 * network. The key must travel in the Authorization header only and
 * must never appear in URLs or thrown errors.
 */
const FAKE_KEY = "TEST-KEY-not-a-real-secret";

function clientWith(fetchImpl: typeof fetch): Gw2ApiClient {
  const clock = fakeClock();
  return new Gw2ApiClient({
    fetch: fetchImpl,
    rateLimiter: false,
    now: clock.now,
    sleep: clock.sleep,
    random: () => 0,
  });
}

const FIXTURES: Record<string, unknown> = {
  "/v2/account/wallet": [
    { id: 1, value: 123_456 },
    { id: 2, value: 50_000 },
  ],
  "/v2/account/materials": [
    { id: 19699, category: 5, count: 250 },
    { id: 19700, category: 5, count: 0 },
  ],
  "/v2/account/bank": [{ id: 19683, count: 10 }, null, { id: 19699, count: 3 }],
  "/v2/account/inventory": [null, { id: 35984, count: 1, binding: "Account" }],
  "/v2/account/recipes": [100, 200, 300],
  "/v2/account/dailycrafting": ["charged_quartz_crystal"],
  "/v2/dailycrafting": ["charged_quartz_crystal", "lump_of_mithrillium"],
  "/v2/characters": [
    {
      name: "Example Character",
      crafting: [
        { discipline: "Weaponsmith", rating: 500, active: true },
        { discipline: "Chef", rating: 400, active: false },
      ],
      bags: [
        {
          id: 8932,
          size: 20,
          inventory: [{ id: 19699, count: 17 }, null],
        },
        null,
      ],
    },
  ],
};

function fixtureFetch(): ReturnType<typeof vi.fn<typeof fetch>> {
  return vi.fn<typeof fetch>(async (input) => {
    const path = new URL(String(input)).pathname;
    const body = FIXTURES[path];
    return body === undefined
      ? jsonResponse(404, { text: "not found" })
      : jsonResponse(200, body);
  });
}

describe("Gw2ApiClient account endpoints", () => {
  it("fetches wallet, materials, bank, shared inventory, recipes, daily crafting", async () => {
    const fetchImpl = fixtureFetch();
    const client = clientWith(fetchImpl);

    expect(await client.accountWallet(FAKE_KEY)).toEqual(
      FIXTURES["/v2/account/wallet"],
    );
    // Zero-count material stacks are data, kept as-is.
    expect(await client.accountMaterials(FAKE_KEY)).toEqual(
      FIXTURES["/v2/account/materials"],
    );
    // Null bank/shared slots are data, kept as-is.
    expect(await client.accountBank(FAKE_KEY)).toEqual(
      FIXTURES["/v2/account/bank"],
    );
    expect(await client.accountInventory(FAKE_KEY)).toEqual(
      FIXTURES["/v2/account/inventory"],
    );
    expect(await client.accountRecipes(FAKE_KEY)).toEqual([100, 200, 300]);
    expect(await client.accountDailyCrafting(FAKE_KEY)).toEqual([
      "charged_quartz_crystal",
    ]);
    expect(await client.dailyCraftingIds()).toEqual(
      FIXTURES["/v2/dailycrafting"],
    );

    for (const [url, init] of fetchImpl.mock.calls) {
      expect(String(url)).not.toContain(FAKE_KEY);
      const path = new URL(String(url)).pathname;
      const headers = init?.headers as Record<string, string>;
      if (path === "/v2/dailycrafting") {
        expect(headers.Authorization).toBeUndefined();
      } else {
        expect(headers.Authorization).toBe(`Bearer ${FAKE_KEY}`);
      }
    }
  });

  it("fetches all characters with crafting and bags in one call", async () => {
    const fetchImpl = fixtureFetch();
    const client = clientWith(fetchImpl);

    const characters = await client.charactersAll(FAKE_KEY);
    expect(characters[0]?.name).toBe("Example Character");
    expect(characters[0]?.crafting?.[0]).toMatchObject({
      discipline: "Weaponsmith",
      rating: 500,
    });
    expect(characters[0]?.bags?.[0]?.inventory[0]).toMatchObject({
      id: 19699,
      count: 17,
    });

    const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v2/characters");
    expect(url.searchParams.get("ids")).toBe("all");
    expect(url.toString()).not.toContain(FAKE_KEY);
  });

  it("rejects an empty key before any request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = clientWith(fetchImpl);
    await expect(client.accountWallet("")).rejects.toBeInstanceOf(RangeError);
    await expect(client.charactersAll("  ")).rejects.toBeInstanceOf(RangeError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("never leaks the key into errors, even when the API echoes it", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(403, { text: `requires scope; token ${FAKE_KEY} denied` }),
    );
    const client = clientWith(fetchImpl);
    for (const call of [
      () => client.accountWallet(FAKE_KEY),
      () => client.accountMaterials(FAKE_KEY),
      () => client.accountBank(FAKE_KEY),
      () => client.accountInventory(FAKE_KEY),
      () => client.accountRecipes(FAKE_KEY),
      () => client.accountDailyCrafting(FAKE_KEY),
      () => client.charactersAll(FAKE_KEY),
    ]) {
      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Gw2HttpError);
      expect((error as Error).message).not.toContain(FAKE_KEY);
      expect(JSON.stringify(error)).not.toContain(FAKE_KEY);
    }
  });

  it("fails validation loudly on a reshaped payload, without values", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, [{ id: "not-a-number", value: FAKE_KEY }]),
    );
    const client = clientWith(fetchImpl);
    const error = await client.accountWallet(FAKE_KEY).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Gw2ValidationError);
    expect((error as Error).message).not.toContain(FAKE_KEY);
  });
});
