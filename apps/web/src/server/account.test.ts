import { Gw2ApiClient } from "@gw2-tools/gw2-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  accountContextForCraft,
  deleteAccountSession,
  getAccountSession,
  postAccountOverview,
  postAccountSession,
  type AccountRouteDeps,
} from "@/server/account-routes";
import { resetAccountCache } from "@/server/account";
import { SlidingWindowLimiter } from "@/server/rate-limit";

/**
 * Account endpoints against a mocked GW2 API (no live network).
 *
 * The security assertions are the point: the pasted API key must
 * appear ONLY in Authorization headers to tokeninfo/createsubtoken,
 * and never in URLs, cookies, responses, or logs. After minting,
 * only the scoped subtoken is used.
 */
const FAKE_KEY =
  "FAKEKEY-1111-2222-3333-444444444444-5555-6666-7777-888888888888";
const FAKE_SUBTOKEN = "fake-subtoken-value-not-a-real-secret";
const NOW = Date.parse("2026-12-20T00:00:00.000Z");

interface MockState {
  permissions: string[];
  tokenType: string;
  /** Pathnames that should answer 401. */
  unauthorized: Set<string>;
  /** Pathnames that should answer 500. */
  failing: Set<string>;
  calls: { path: string; url: string; authorization: string | null }[];
}

function mockFetch(state: MockState): typeof fetch {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    state.calls.push({
      path: url.pathname,
      url: url.toString(),
      authorization: headers.Authorization ?? null,
    });
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (state.unauthorized.has(url.pathname)) {
      // Echo the credential back like a hostile/buggy upstream would;
      // it must still never reach our responses or logs.
      return json(401, { text: `invalid token ${headers.Authorization}` });
    }
    if (state.failing.has(url.pathname)) {
      return json(500, { text: "upstream boom" });
    }
    switch (url.pathname) {
      case "/v2/tokeninfo":
        return json(200, {
          id: "token-id",
          name: "test key",
          type: state.tokenType,
          permissions: state.permissions,
        });
      case "/v2/createsubtoken":
        return json(200, { subtoken: FAKE_SUBTOKEN });
      case "/v2/account":
        return json(200, {
          id: "account-id",
          name: "Example.1234",
          age: 1000,
          world: 1001,
          guilds: [],
          created: "2012-08-28T00:00:00Z",
          access: ["GuildWars2"],
          commander: false,
        });
      case "/v2/account/wallet":
        return json(200, [
          { id: 1, value: 123_456 },
          { id: 2, value: 50_000 },
          { id: 3, value: 10 },
          { id: 999, value: 5 },
        ]);
      case "/v2/currencies":
        return json(200, [
          { id: 1, name: "Coin", description: "", order: 1 },
          { id: 2, name: "Karma", description: "", order: 2 },
          { id: 3, name: "Laurel", description: "", order: 3 },
        ]);
      case "/v2/account/materials":
        return json(200, [
          { id: 19699, category: 5, count: 250 },
          { id: 19700, category: 5, count: 0 },
        ]);
      case "/v2/account/bank":
        return json(200, [
          { id: 19683, count: 10 },
          null,
          { id: 19699, count: 3 },
        ]);
      case "/v2/account/inventory":
        return json(200, [null, { id: 35984, count: 1 }]);
      case "/v2/account/recipes":
        return json(200, [100, 200, 300]);
      case "/v2/account/dailycrafting":
        return json(200, ["charged_quartz_crystal"]);
      case "/v2/dailycrafting":
        return json(200, ["charged_quartz_crystal", "lump_of_mithrillium"]);
      case "/v2/characters":
        return json(200, [
          {
            name: "Char A",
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
          {
            name: "Char B",
            crafting: [
              { discipline: "Weaponsmith", rating: 450, active: true },
              { discipline: "Tailor", rating: 500, active: false },
            ],
            bags: [
              { id: 8932, size: 20, inventory: [{ id: 19683, count: 2 }] },
            ],
          },
        ]);
      default:
        return json(404, { text: "not found" });
    }
  });
}

function makeDeps(
  state: MockState,
  env: Record<string, string | undefined> = {},
): AccountRouteDeps {
  const client = new Gw2ApiClient({
    fetch: mockFetch(state),
    rateLimiter: false,
    maxRetries: 0,
    now: () => NOW,
    sleep: async () => {},
    random: () => 0,
  });
  return {
    client,
    now: () => NOW,
    limiter: new SlidingWindowLimiter(() => NOW),
    env: {
      NODE_ENV: "production",
      ACCOUNT_SESSION_SECRET: "test-session-secret-at-least-16-chars",
      ...env,
    },
    turnstileFetch: vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ success: true }), { status: 200 }),
    ),
  };
}

function freshState(overrides: Partial<MockState> = {}): MockState {
  return {
    permissions: [
      "account",
      "inventories",
      "characters",
      "wallet",
      "unlocks",
      "progression",
      // Excess scopes the subtoken must NOT inherit:
      "tradingpost",
      "guilds",
      "pvp",
    ],
    tokenType: "APIKey",
    unauthorized: new Set(),
    failing: new Set(),
    calls: [],
    ...overrides,
  };
}

function postJson(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(`https://example.test${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "example.test",
      origin: "https://example.test",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function cookieFrom(response: Response): string {
  const setCookie = response.headers.get("set-cookie") ?? "";
  return setCookie.split(";")[0] ?? "";
}

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetAccountCache();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
});

function expectNoSecrets(text: string): void {
  expect(text).not.toContain(FAKE_KEY);
  expect(text).not.toContain(FAKE_SUBTOKEN);
}

function expectLogsClean(): void {
  for (const call of errorSpy.mock.calls) {
    expectNoSecrets(call.map(String).join(" "));
  }
}

describe("account session creation", () => {
  it("mints a scoped, expiring, URL-restricted subtoken and discards the key", async () => {
    const state = freshState();
    const deps = makeDeps(state);
    const response = await postAccountSession(
      postJson("/api/account/session", { apiKey: FAKE_KEY }),
      deps,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");

    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("Max-Age=7200");
    expectNoSecrets(setCookie);

    const bodyText = await response.text();
    expectNoSecrets(bodyText);
    const body = JSON.parse(bodyText);
    expect(body.status).toMatchObject({
      connected: true,
      accountName: "Example.1234",
      missingScopes: [],
    });
    expect(body.status.scopes).not.toContain("tradingpost");

    // The key went only to tokeninfo + createsubtoken, header-only.
    const keyCalls = state.calls.filter(
      (call) => call.authorization === `Bearer ${FAKE_KEY}`,
    );
    expect(keyCalls.map((call) => call.path).sort()).toEqual([
      "/v2/createsubtoken",
      "/v2/tokeninfo",
    ]);
    for (const call of state.calls) {
      expect(call.url).not.toContain(FAKE_KEY);
      expect(call.url).not.toContain(FAKE_SUBTOKEN);
      if (
        !keyCalls.includes(call) &&
        call.path !== "/v2/currencies" &&
        call.path !== "/v2/dailycrafting"
      ) {
        expect(call.authorization).toBe(`Bearer ${FAKE_SUBTOKEN}`);
      }
    }

    // Subtoken request: least-privilege scopes, 2h expiry, URL allowlist.
    const mint = state.calls.find((call) => call.path === "/v2/createsubtoken");
    const mintUrl = new URL(mint?.url ?? "");
    expect(mintUrl.searchParams.get("permissions")).toBe(
      "account,inventories,characters,wallet,unlocks,progression",
    );
    expect(mintUrl.searchParams.get("expire")).toBe(
      new Date(NOW + 2 * 60 * 60 * 1000).toISOString(),
    );
    expect(mintUrl.searchParams.get("urls")).toContain("/v2/account/wallet");
    expect(mintUrl.searchParams.get("urls")).not.toContain("commerce");
    expectLogsClean();
  });

  it("aggregates the overview (wallet, inventory, disciplines, daily)", async () => {
    const state = freshState();
    const deps = makeDeps(state);
    const response = await postAccountSession(
      postJson("/api/account/session", { apiKey: FAKE_KEY }),
      deps,
    );
    const { overview } = await response.json();
    expect(overview.accountName).toBe("Example.1234");
    expect(overview.wallet).toEqual([
      { currencyId: 1, name: "Coin", icon: null, slug: "coin", value: 123_456 },
      {
        currencyId: 2,
        name: "Karma",
        icon: null,
        slug: "karma",
        value: 50_000,
      },
      { currencyId: 3, name: "Laurel", icon: null, slug: "laurel", value: 10 },
      {
        currencyId: 999,
        name: "Currency 999",
        icon: null,
        slug: null,
        value: 5,
      },
    ]);
    // materials 250 + bank 13 + shared 1 + character bags 19 = 283,
    // across 3 distinct items (19699, 19683, 35984).
    expect(overview.inventory).toEqual({
      distinctItems: 3,
      totalItems: 283,
      materials: { distinctItems: 1, totalItems: 250 },
      bank: { distinctItems: 2, totalItems: 13 },
      shared: { distinctItems: 1, totalItems: 1 },
      characters: { distinctItems: 2, totalItems: 19 },
    });
    expect(overview.disciplines).toContainEqual({
      discipline: "Weaponsmith",
      rating: 500,
      characters: [
        { name: "Char A", rating: 500, active: true },
        { name: "Char B", rating: 450, active: true },
      ],
    });
    expect(overview.unlockedRecipeCount).toBe(3);
    expect(overview.dailyCrafting).toEqual({
      entries: [
        {
          id: "charged_quartz_crystal",
          label: "Charged Quartz Crystal",
          done: true,
        },
        {
          id: "lump_of_mithrillium",
          label: "Lump Of Mithrillium",
          done: false,
        },
      ],
      doneCount: 1,
      total: 2,
    });
    expect(overview.warnings).toEqual([]);
  });

  it("degrades per missing scope instead of failing", async () => {
    const state = freshState({ permissions: ["account", "inventories"] });
    const deps = makeDeps(state);
    const response = await postAccountSession(
      postJson("/api/account/session", { apiKey: FAKE_KEY }),
      deps,
    );
    expect(response.status).toBe(200);
    const { status, overview } = await response.json();
    expect(status.missingScopes).toEqual(["characters", "wallet", "unlocks"]);
    expect(overview.wallet).toBeNull();
    expect(overview.disciplines).toBeNull();
    expect(overview.unlockedRecipeCount).toBeNull();
    expect(overview.dailyCrafting).toBeNull();
    expect(overview.inventory.materials).toEqual({
      distinctItems: 1,
      totalItems: 250,
    });
    expect(overview.inventory.characters).toBeNull();
    // No calls to endpoints whose scope is missing.
    const paths = state.calls.map((call) => call.path);
    expect(paths).not.toContain("/v2/account/wallet");
    expect(paths).not.toContain("/v2/characters");
    expect(paths).not.toContain("/v2/account/recipes");
  });

  it("rejects invalid keys, subtokens, and keys without account scope", async () => {
    const invalid = freshState({ unauthorized: new Set(["/v2/tokeninfo"]) });
    const invalidResponse = await postAccountSession(
      postJson("/api/account/session", { apiKey: FAKE_KEY }),
      makeDeps(invalid),
    );
    expect(invalidResponse.status).toBe(401);
    expectNoSecrets(await invalidResponse.text());
    expect(invalidResponse.headers.get("set-cookie")).toBeNull();

    const subtoken = freshState({ tokenType: "Subtoken" });
    const subtokenResponse = await postAccountSession(
      postJson("/api/account/session", { apiKey: FAKE_KEY }),
      makeDeps(subtoken),
    );
    expect(subtokenResponse.status).toBe(400);
    expect((await subtokenResponse.json()).error.code).toBe("subtoken_not_key");

    const noAccount = freshState({ permissions: ["wallet"] });
    const noAccountResponse = await postAccountSession(
      postJson("/api/account/session", { apiKey: FAKE_KEY }),
      makeDeps(noAccount),
    );
    expect(noAccountResponse.status).toBe(403);
    expect((await noAccountResponse.json()).error.code).toBe("missing_scope");
    expectLogsClean();
  });

  it("a just-minted subtoken being rejected is a 502, not session-expired", async () => {
    const state = freshState({ unauthorized: new Set(["/v2/account"]) });
    const response = await postAccountSession(
      postJson("/api/account/session", { apiKey: FAKE_KEY }),
      makeDeps(state),
    );
    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe("upstream_unavailable");
    expect(response.headers.get("set-cookie")).toBeNull();
    expectLogsClean();
  });

  it("validates the body without echoing the key", async () => {
    const deps = makeDeps(freshState());
    for (const body of [
      {},
      { apiKey: "short" },
      { apiKey: `${FAKE_KEY} with space` },
      { apiKey: FAKE_KEY, extra: true },
    ]) {
      const response = await postAccountSession(
        postJson("/api/account/session", body),
        deps,
      );
      expect(response.status).toBe(400);
      expectNoSecrets(await response.text());
    }
  });

  it("rejects cross-origin posts and rate-limits session creation", async () => {
    const deps = makeDeps(freshState());
    const crossOrigin = await postAccountSession(
      postJson(
        "/api/account/session",
        { apiKey: FAKE_KEY },
        { origin: "https://evil.test" },
      ),
      deps,
    );
    expect(crossOrigin.status).toBe(403);

    let last: Response | undefined;
    for (let attempt = 0; attempt < 11; attempt++) {
      last = await postAccountSession(
        postJson("/api/account/session", { apiKey: FAKE_KEY }),
        deps,
      );
    }
    expect(last?.status).toBe(429);
    expect(last?.headers.get("retry-after")).toBeTruthy();
    expectNoSecrets(await last!.text());
  });

  it("enforces Turnstile only when configured", async () => {
    const deps = makeDeps(freshState(), {
      TURNSTILE_SECRET_KEY: "test-turnstile-secret",
    });
    const missing = await postAccountSession(
      postJson("/api/account/session", { apiKey: FAKE_KEY }),
      deps,
    );
    expect(missing.status).toBe(403);
    expect((await missing.json()).error.code).toBe("captcha_required");

    const ok = await postAccountSession(
      postJson("/api/account/session", {
        apiKey: FAKE_KEY,
        turnstileToken: "token-from-widget",
      }),
      deps,
    );
    expect(ok.status).toBe(200);

    const failingDeps = makeDeps(freshState(), {
      TURNSTILE_SECRET_KEY: "test-turnstile-secret",
    });
    failingDeps.turnstileFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ success: false }), { status: 200 }),
    );
    const failed = await postAccountSession(
      postJson("/api/account/session", {
        apiKey: FAKE_KEY,
        turnstileToken: "bad-token",
      }),
      failingDeps,
    );
    expect(failed.status).toBe(403);
    expect((await failed.json()).error.code).toBe("captcha_failed");
  });
});

describe("account session use", () => {
  async function connect(deps: AccountRouteDeps): Promise<string> {
    const response = await postAccountSession(
      postJson("/api/account/session", { apiKey: FAKE_KEY }),
      deps,
    );
    expect(response.status).toBe(200);
    await response.text();
    return cookieFrom(response);
  }

  it("status, cached overview, refresh, and forget", async () => {
    const state = freshState();
    const deps = makeDeps(state);
    const cookie = await connect(deps);

    const statusResponse = await getAccountSession(
      new Request("https://example.test/api/account/session", {
        headers: { cookie },
      }),
      deps,
    );
    expect((await statusResponse.json()).status.connected).toBe(true);

    const callsAfterConnect = state.calls.length;
    const overviewResponse = await postAccountOverview(
      postJson("/api/account", {}, { cookie }),
      deps,
    );
    expect(overviewResponse.status).toBe(200);
    expectNoSecrets(await overviewResponse.text());
    // Served from the hashed cache: no new upstream calls.
    expect(state.calls.length).toBe(callsAfterConnect);

    const refreshResponse = await postAccountOverview(
      postJson("/api/account", { refresh: true }, { cookie }),
      deps,
    );
    expect(refreshResponse.status).toBe(200);
    expect(state.calls.length).toBeGreaterThan(callsAfterConnect);

    const forgetResponse = await deleteAccountSession(
      new Request("https://example.test/api/account/session", {
        method: "DELETE",
        headers: {
          cookie,
          host: "example.test",
          origin: "https://example.test",
        },
      }),
      deps,
    );
    expect(forgetResponse.headers.get("set-cookie")).toContain("Max-Age=0");
    // Cache evicted: the next overview refetches upstream.
    const callsAfterForget = state.calls.length;
    await postAccountOverview(postJson("/api/account", {}, { cookie }), deps);
    expect(state.calls.length).toBeGreaterThan(callsAfterForget);
    expectLogsClean();
  });

  it("rejects tampered cookies and missing sessions", async () => {
    const deps = makeDeps(freshState());
    const cookie = await connect(deps);
    const tampered = `${cookie.slice(0, -4)}AAAA`;
    const tamperedResponse = await postAccountOverview(
      postJson("/api/account", {}, { cookie: tampered }),
      deps,
    );
    expect(tamperedResponse.status).toBe(401);

    const anonymous = await postAccountOverview(
      postJson("/api/account", {}),
      deps,
    );
    expect(anonymous.status).toBe(401);
    expect((await anonymous.json()).error.code).toBe("no_session");
  });

  it("expired subtoken upstream clears the cookie with a clean error", async () => {
    const state = freshState();
    const deps = makeDeps(state);
    const cookie = await connect(deps);
    state.unauthorized.add("/v2/account");
    const response = await postAccountOverview(
      postJson("/api/account", { refresh: true }, { cookie }),
      deps,
    );
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("session_expired");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expectLogsClean();
  });

  it("a failing section degrades with a warning, not a failure", async () => {
    const state = freshState({ failing: new Set(["/v2/characters"]) });
    const deps = makeDeps(state);
    const response = await postAccountSession(
      postJson("/api/account/session", { apiKey: FAKE_KEY }),
      deps,
    );
    expect(response.status).toBe(200);
    const { overview } = await response.json();
    expect(overview.disciplines).toBeNull();
    expect(overview.warnings).toEqual([
      "Characters could not be loaded from the GW2 API.",
    ]);
    // Materials/bank/shared still counted.
    expect(overview.inventory.totalItems).toBe(264);
  });

  it("craft context carries owned items, currencies, unlocks, disciplines", async () => {
    const deps = makeDeps(freshState());
    const cookie = await connect(deps);
    const { context } = await accountContextForCraft(
      postJson("/api/craft", {}, { cookie }),
      deps,
    );
    expect(context.ownedItems.get(19699)).toBe(270);
    expect(context.ownedItems.get(19683)).toBe(12);
    expect(context.ownedCurrencies.get("karma")).toBe(50_000);
    expect(context.ownedCurrencies.get("coin")).toBe(123_456);
    expect(context.unlockedRecipeIds).toEqual(new Set([100, 200, 300]));
    expect(context.disciplines?.get("Weaponsmith")).toBe(500);
    expect(context.disciplines?.get("Chef")).toBe(400);
  });
});
