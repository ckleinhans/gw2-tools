import { appState, type Db } from "@gw2-tools/db";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as health } from "@/app/api/health/route";
import { GET as itemDetail } from "@/app/api/items/[id]/route";
import { GET as itemRecipes } from "@/app/api/items/[id]/recipes/route";
import { GET as rankings } from "@/app/api/rankings/route";
import { GET as search } from "@/app/api/search/route";
import { freshEmptyDb, freshSeededDb } from "@/test-utils";

let currentDb: Db | null = null;

vi.mock("@/server/db", () => ({
  getDb: () => currentDb,
  resetDbCache: () => {},
}));

function request(path: string): Request {
  return new Request(`http://localhost${path}`);
}

describe("internal API routes (pglite fixture)", () => {
  beforeAll(async () => {
    currentDb = await freshSeededDb();
  });

  it("search matches substrings with prices and cache headers", async () => {
    const response = await search(request("/api/search?q=iron"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain(
      "stale-while-revalidate",
    );
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    const body = await response.json();
    expect(body.total).toBe(2);
    expect(body.results.map((r: { name: string }) => r.name)).toContain(
      "Iron Ore",
    );
    expect(body.freshness.status).toBe("ok");
  });

  it("search rejects bad params without leaking internals", async () => {
    for (const path of [
      "/api/search",
      "/api/search?q=",
      "/api/search?q=iron&limit=0",
      "/api/search?q=iron&limit=1000",
      "/api/search?q=iron&sort=name;drop",
      "/api/search?q=iron&offset=-1",
    ]) {
      const response = await search(request(path));
      expect(response.status, path).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe("bad_request");
      expect(JSON.stringify(body)).not.toMatch(/stack|select |drizzle/i);
    }
  });

  it("search treats LIKE wildcards literally", async () => {
    const response = await search(request("/api/search?q=%25"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.total).toBe(0);
  });

  it("rankings returns categories with metric kinds", async () => {
    const response = await rankings(request("/api/rankings"));
    expect(response.status).toBe(200);
    const body = await response.json();
    const craft = body.categories.find(
      (c: { category: string }) => c.category === "craft-profit",
    );
    expect(craft.metricKind).toBe("copper");
    expect(craft.rows[0]).toMatchObject({ itemId: 19683, metric: 121 });
    // Front-page delta metrics are fractions end to end (worker stores
    // 0.125 for +12.5%); the web tier must not re-read them as percent.
    const deltaUp = body.categories.find(
      (c: { category: string }) => c.category === "delta-up",
    );
    expect(deltaUp.metricKind).toBe("fraction");
    expect(deltaUp.rows[0]).toMatchObject({ itemId: 19699, metric: 0.125 });
    // Categories with no rows still appear (graceful empty state).
    const salvage = body.categories.find(
      (c: { category: string }) => c.category === "salvage-profit",
    );
    expect(salvage.rows).toEqual([]);
  });

  it("rankings rejects unknown category", async () => {
    const response = await rankings(request("/api/rankings?category=nope"));
    expect(response.status).toBe(400);
  });

  it("item detail includes computed cost, breakdown, and history", async () => {
    const response = await itemDetail(request("/api/items/19683"), {
      params: Promise.resolve({ id: "19683" }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.item.name).toBe("Iron Ingot");
    expect(body.item.price.sellPrice).toBe(500);
    expect(body.item.computed.method).toBe("craft");
    expect(body.item.computed.profit).toBe(121);
    // Exact rational 605/2 rounds half-up to 303 copper.
    expect(body.item.computed.breakdown.unitCostCopper).toBe(303);
    expect(body.item.computed.breakdown.ingredients[0]).toMatchObject({
      itemId: 19699,
      name: "Iron Ore",
      quantity: 3,
      totalCostCopper: 303,
    });
    expect(body.item.history.length).toBeGreaterThan(0);
  });

  it("item detail 404s unknown items and 400s bad ids", async () => {
    const missing = await itemDetail(request("/api/items/424242"), {
      params: Promise.resolve({ id: "424242" }),
    });
    expect(missing.status).toBe(404);
    for (const id of ["abc", "-1", "1.5", "99999999999"]) {
      const response = await itemDetail(request(`/api/items/${id}`), {
        params: Promise.resolve({ id }),
      });
      expect(response.status, id).toBe(400);
    }
    const badRange = await itemDetail(
      request("/api/items/19683?range=forever"),
      { params: Promise.resolve({ id: "19683" }) },
    );
    expect(badRange.status).toBe(400);
  });

  it("recipes route returns producing/used-in plus wiki rows", async () => {
    const response = await itemRecipes(request("/api/items/19683/recipes"), {
      params: Promise.resolve({ id: "19683" }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.recipes.producing).toHaveLength(1);
    expect(body.recipes.producing[0].ingredients).toHaveLength(2);
    expect(body.vendorOffers[0]).toMatchObject({
      vendorName: "Test Vendor",
      source: "wiki",
    });
    expect(body.forgeRecipes[0].ingredients[0]).toMatchObject({
      itemId: 19699,
      count: 10,
    });

    const usedIn = await itemRecipes(request("/api/items/19699/recipes"), {
      params: Promise.resolve({ id: "19699" }),
    });
    const usedBody = await usedIn.json();
    expect(usedBody.recipes.usedIn).toHaveLength(1);
    expect(usedBody.recipes.usedInTotal).toBe(1);
  });

  it("health reports ok with counts and no-store", async () => {
    const response = await health(request("/api/health"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body.status).toBe("ok");
    expect(body.counts.items).toBe(6);
    expect(body.freshness.computedAt).toBeTruthy();
    expect(body.build).toBeTruthy();
  });

  it("health reports per-job staleness; strict mode 503s when stale", async () => {
    // Fixture has no job successes recorded: every scheduled job is
    // stale, default health still 200s (compose contract), strict
    // 503s (heartbeat monitor contract).
    const body = await (await health(request("/api/health"))).json();
    expect(body.degraded).toBe(true);
    expect(body.staleJobs).toContain("sync-prices");
    const prices = body.jobs.find(
      (job: { name: string }) => job.name === "sync-prices",
    );
    expect(prices).toMatchObject({
      lastSuccessAt: null,
      ageSeconds: null,
      staleAfterSeconds: 1800,
      stale: true,
    });
    expect((await health(request("/api/health?strict=1"))).status).toBe(503);

    // Record fresh successes for every scheduled job: no longer
    // degraded, strict passes.
    if (!currentDb) throw new Error("fixture db missing");
    const now = new Date().toISOString();
    await currentDb.insert(appState).values(
      body.jobs.map((job: { name: string }) => ({
        key: `job:${job.name}:last_success_at`,
        value: now,
      })),
    );
    const fresh = await health(request("/api/health?strict=1"));
    expect(fresh.status).toBe(200);
    const freshBody = await fresh.json();
    expect(freshBody.degraded).toBe(false);
    expect(freshBody.staleJobs).toEqual([]);
    expect(
      freshBody.jobs.every(
        (job: { stale: boolean; ageSeconds: number | null }) =>
          !job.stale && job.ageSeconds !== null && job.ageSeconds < 60,
      ),
    ).toBe(true);
  });
});

describe("internal API routes (empty / unconfigured database)", () => {
  it("empty database: search/rankings empty, health ok-empty", async () => {
    currentDb = await freshEmptyDb();
    const searchResponse = await search(request("/api/search?q=iron"));
    expect(searchResponse.status).toBe(200);
    expect((await searchResponse.json()).total).toBe(0);

    const rankingsResponse = await rankings(request("/api/rankings"));
    expect(rankingsResponse.status).toBe(200);
    const rankingsBody = await rankingsResponse.json();
    expect(
      rankingsBody.categories.every(
        (c: { rows: unknown[] }) => c.rows.length === 0,
      ),
    ).toBe(true);
    expect(rankingsBody.freshness.status).toBe("empty");

    const healthResponse = await health(request("/api/health"));
    expect(healthResponse.status).toBe(200);
    expect((await healthResponse.json()).status).toBe("empty");
  });

  it("unconfigured database: data routes 503 generic, health 503", async () => {
    currentDb = null;
    const searchResponse = await search(request("/api/search?q=iron"));
    expect(searchResponse.status).toBe(503);
    const body = await searchResponse.json();
    expect(body.error.code).toBe("unavailable");
    expect(JSON.stringify(body)).not.toMatch(/DATABASE_URL|postgres:\/\//);

    const healthResponse = await health(request("/api/health"));
    expect(healthResponse.status).toBe(503);
    expect((await healthResponse.json()).database).toBe("not-configured");
  });
});
