import { Gw2HttpError, type Gw2ApiClient } from "@gw2-tools/gw2-api";
import type { Db } from "@gw2-tools/db";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { AccountScope } from "@/lib/account-types";
import { getAccountValue, type AccountValueDeps } from "@/server/account-value";
import type { AccountSession } from "@/server/account-session";
import { freshSeededDb } from "@/test-utils";

/**
 * Account value against a mocked GW2 API and the seeded test DB
 * (iron ore buy 100 / sell 120, iron ingot buy 400 / sell 500,
 * karma 2c, laurel 50c). No live network. The subtoken must reach
 * the client calls and nothing else: not the result, not the logs.
 */
const FAKE_SUBTOKEN = "fake-subtoken-value-not-a-real-secret";
const NOW = Date.parse("2026-12-20T00:00:00.000Z");

function session(scopes: AccountScope[]): AccountSession {
  return {
    subtoken: FAKE_SUBTOKEN,
    scopes,
    accountName: "Example.1234",
    expiresAt: NOW + 60_000,
  };
}

const FULL_SCOPES: AccountScope[] = [
  "account",
  "inventories",
  "characters",
  "wallet",
  "unlocks",
];

function mockClient(overrides: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const record = (name: string, value: unknown) => async (token: string) => {
    calls.push(`${name}:${token === FAKE_SUBTOKEN ? "subtoken" : "other"}`);
    return value;
  };
  const client = {
    accountMaterials: record("materials", [
      { id: 19699, category: 5, count: 10 },
      { id: 19700, category: 5, count: 0 },
    ]),
    accountBank: record("bank", [
      { id: 19683, count: 2 },
      { id: 19699, count: 3, binding: "Account" },
      null,
    ]),
    accountInventory: record("shared", [null, { id: 19699, count: 1 }]),
    charactersAll: record("characters", [
      {
        name: "Char A",
        bags: [
          { id: 8932, size: 20, inventory: [{ id: 19699, count: 17 }, null] },
          null,
        ],
      },
    ]),
    accountWallet: record("wallet", [
      { id: 1, value: 123_456 },
      { id: 2, value: 1_000 },
      { id: 3, value: 10 },
      { id: 999, value: 5 },
    ]),
    currencies: async () => ({
      items: [
        { id: 1, name: "Coin" },
        { id: 2, name: "Karma" },
        { id: 3, name: "Laurel" },
      ],
    }),
    ...overrides,
  };
  return { client: client as unknown as Gw2ApiClient, calls };
}

// One seeded DB for the file: the valuation only reads, and a fresh
// pglite instance per test is needlessly heavy.
let seededDb: Db;
beforeAll(async () => {
  seededDb = await freshSeededDb();
});

function deps(client: Gw2ApiClient, withDb = true): AccountValueDeps {
  return { client, db: withDb ? seededDb : null, now: () => NOW };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getAccountValue", () => {
  it("values every source plus the wallet", async () => {
    const { client, calls } = mockClient();
    const result = await getAccountValue(session(FULL_SCOPES), deps(client));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(calls.sort()).toEqual([
      "bank:subtoken",
      "characters:subtoken",
      "materials:subtoken",
      "shared:subtoken",
      "wallet:subtoken",
    ]);
    expect(result.sections.map((section) => section.status)).toEqual([
      "ok",
      "ok",
      "ok",
      "ok",
    ]);
    expect(result.walletSection.status).toBe("ok");
    // Ore list unit 101 x 28 valued (3 bound excluded) + ingot 424 x 2.
    expect(result.valuation.itemsListValue).toBe(28 * 101 + 2 * 424);
    // Ore instant unit 85 x 28 + ingot 340 x 2.
    expect(result.valuation.itemsInstantValue).toBe(28 * 85 + 2 * 340);
    // Coin exact + karma 1,000 x 2c + laurel 10 x 50c; 999 unpriced.
    expect(result.valuation.walletValue).toBe(123_456 + 2_000 + 500);
    expect(result.valuation.unpricedCurrencies).toBe(1);
    expect(result.valuation.boundUnits).toBe(3);
    expect(result.valuation.topHoldings[0]).toMatchObject({
      name: "Iron Ore",
      count: 28,
      boundCount: 3,
    });
    expect(result.pricesAvailable).toBe(true);
    expect(result.pricesAsOf).not.toBeNull();
    expect(JSON.stringify(result)).not.toContain(FAKE_SUBTOKEN);
  });

  it("degrades per section when scopes are missing", async () => {
    const { client, calls } = mockClient();
    const result = await getAccountValue(
      session(["account", "wallet"]),
      deps(client),
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // Only the wallet endpoint was called.
    expect(calls).toEqual(["wallet:subtoken"]);
    expect(result.sections.map((section) => section.status)).toEqual([
      "missing-scope",
      "missing-scope",
      "missing-scope",
      "missing-scope",
    ]);
    expect(result.sections[0]?.message).toContain("'inventories'");
    expect(result.sections[3]?.message).toContain("'characters'");
    expect(result.valuation.itemsListValue).toBe(0);
    expect(result.valuation.walletValue).toBeGreaterThan(0);
  });

  it("needs inventories as well as characters for character bags", async () => {
    const { client } = mockClient();
    const result = await getAccountValue(
      session(["account", "characters"]),
      deps(client),
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const characters = result.sections.find(
      (section) => section.source === "characters",
    );
    expect(characters?.status).toBe("missing-scope");
    expect(characters?.message).toContain("'inventories'");
    expect(result.walletSection.status).toBe("missing-scope");
  });

  it("keeps other sections when one upstream call fails, without leaking the subtoken", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { client } = mockClient({
      accountBank: async () => {
        throw new Gw2HttpError(
          "/v2/account/bank",
          500,
          `boom ${FAKE_SUBTOKEN}`,
        );
      },
    });
    const result = await getAccountValue(session(FULL_SCOPES), deps(client));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const bank = result.sections.find((section) => section.source === "bank");
    expect(bank?.status).toBe("unavailable");
    expect(bank?.message).toContain("Bank could not be loaded");
    expect(
      result.sections.filter((section) => section.status === "ok"),
    ).toHaveLength(3);
    expect(JSON.stringify(result)).not.toContain(FAKE_SUBTOKEN);
    expect(log.mock.calls.flat().join(" ")).not.toContain(FAKE_SUBTOKEN);
  });

  it("reports an expired session when every call is rejected", async () => {
    const reject = async () => {
      throw new Gw2HttpError("/v2/account/bank", 401, "invalid token");
    };
    const { client } = mockClient({
      accountMaterials: reject,
      accountBank: reject,
      accountInventory: reject,
      charactersAll: reject,
      accountWallet: reject,
    });
    const result = await getAccountValue(session(FULL_SCOPES), deps(client));
    expect(result).toEqual({ status: "session-expired" });
  });

  it("still values coin when the price database is unavailable", async () => {
    const { client } = mockClient();
    const result = await getAccountValue(
      session(FULL_SCOPES),
      deps(client, false),
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.pricesAvailable).toBe(false);
    expect(result.valuation.itemsListValue).toBe(0);
    expect(result.valuation.unpricedUnits).toBeGreaterThan(0);
    expect(result.valuation.walletValue).toBe(123_456);
  });
});
