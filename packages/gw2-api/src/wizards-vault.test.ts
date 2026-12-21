import { describe, expect, it, vi } from "vitest";

import { Gw2ApiClient } from "./client.js";
import { Gw2ValidationError } from "./errors.js";
import { fakeClock, jsonResponse } from "./test-utils.js";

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

const LISTING = {
  id: 1,
  item_id: 101574,
  item_count: 1,
  type: "Featured",
  cost: 500,
};

const OBJECTIVE = {
  id: 20,
  title: "Perform 3 Combo Skills in Combat",
  track: "PvE",
  acclaim: 10,
};

describe("Gw2ApiClient Wizard's Vault", () => {
  it("fetches the current season with its listing/objective ids", async () => {
    const season = {
      title: "Example Season",
      start: "2026-01-01T00:00:00Z",
      end: "2026-04-01T00:00:00Z",
      listings: [1, 2],
      objectives: [20, 229],
    };
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, season),
    );
    const client = clientWith(fetchImpl);

    expect(await client.wizardsVault()).toEqual(season);
    const url = new URL(String(vi.mocked(fetchImpl).mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v2/wizardsvault");
    // Public endpoint: no key is sent.
    expect(url.searchParams.get("access_token")).toBeNull();
  });

  it("fetches listings and objectives in bulk, reporting missing ids", async () => {
    const payloads: Record<string, unknown> = {
      "/v2/wizardsvault/listings": [LISTING],
      "/v2/wizardsvault/objectives": [OBJECTIVE],
    };
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      jsonResponse(206, payloads[new URL(String(url)).pathname]),
    );
    const client = clientWith(fetchImpl);

    const listings = await client.wizardsVaultListings([1, 999_999]);
    expect(listings.items).toEqual([LISTING]);
    expect(listings.missingIds).toEqual([999_999]);

    const objectives = await client.wizardsVaultObjectives([20, 999_998]);
    expect(objectives.items).toEqual([OBJECTIVE]);
    expect(objectives.missingIds).toEqual([999_998]);

    const paths = vi
      .mocked(fetchImpl)
      .mock.calls.map(([url]) => new URL(String(url)).pathname);
    expect(paths).toEqual([
      "/v2/wizardsvault/listings",
      "/v2/wizardsvault/objectives",
    ]);
  });

  it("fetches id lists and pages for listings and objectives", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const parsed = new URL(String(url));
      if (parsed.searchParams.has("page")) {
        return jsonResponse(
          200,
          [parsed.pathname.endsWith("listings") ? LISTING : OBJECTIVE],
          { "x-page-total": "1", "x-result-total": "1" },
        );
      }
      return jsonResponse(200, [1, 2, 3]);
    });
    const client = clientWith(fetchImpl);

    expect(await client.wizardsVaultListingIds()).toEqual([1, 2, 3]);
    expect(await client.wizardsVaultObjectiveIds()).toEqual([1, 2, 3]);
    const listingsPage = await client.wizardsVaultListingsPage();
    expect(listingsPage.items).toEqual([LISTING]);
    expect(listingsPage.resultTotal).toBe(1);
    const objectivesPage = await client.wizardsVaultObjectivesPage({
      page: 0,
      pageSize: 50,
    });
    expect(objectivesPage.items).toEqual([OBJECTIVE]);
  });

  it("passes unknown fields and new shelf/track values through", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      jsonResponse(200, [
        new URL(String(url)).pathname.endsWith("listings")
          ? { ...LISTING, type: "SomeFutureShelf", purchase_limit: 3 }
          : { ...OBJECTIVE, track: "SomeFutureTrack" },
      ]),
    );
    const client = clientWith(fetchImpl);

    const { items: listings } = await client.wizardsVaultListings([1]);
    expect(listings[0]).toMatchObject({
      type: "SomeFutureShelf",
      purchase_limit: 3,
    });
    const { items: objectives } = await client.wizardsVaultObjectives([20]);
    expect(objectives[0]?.track).toBe("SomeFutureTrack");
  });

  it("rejects payloads missing relied-on fields", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, [{ id: 1, item_id: 2 }]),
    );
    const client = clientWith(fetchImpl);

    const error = await client
      .wizardsVaultListings([1])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Gw2ValidationError);
    expect((error as Error).message).toContain("/v2/wizardsvault/listings");
  });
});
