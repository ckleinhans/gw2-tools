import { describe, expect, it, vi } from "vitest";

import { Gw2ApiClient } from "./client.js";
import { Gw2HttpError } from "./errors.js";
import { fakeClock, jsonResponse } from "./test-utils.js";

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

describe("Gw2ApiClient authenticated endpoints", () => {
  it("fetches token info with the key in the Authorization header only", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, {
        id: "token-id",
        name: "my key",
        type: "APIKey",
        permissions: ["account", "wallet"],
      }),
    );
    const client = clientWith(fetchImpl);

    const info = await client.tokenInfo(FAKE_KEY);
    expect(info.permissions).toEqual(["account", "wallet"]);

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(new URL(String(url)).pathname).toBe("/v2/tokeninfo");
    expect(String(url)).not.toContain(FAKE_KEY);
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${FAKE_KEY}`);
  });

  it("creates a subtoken with permissions, expiry, and URL restrictions", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, { subtoken: "fake-subtoken-value" }),
    );
    const client = clientWith(fetchImpl);

    const expire = new Date("2030-01-01T00:00:00.000Z");
    const { subtoken } = await client.createSubtoken(FAKE_KEY, {
      permissions: ["account", "wallet"],
      expire,
      urls: ["/v2/account", "/v2/account/wallet"],
    });
    expect(subtoken).toBe("fake-subtoken-value");

    const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v2/createsubtoken");
    expect(url.searchParams.get("permissions")).toBe("account,wallet");
    expect(url.searchParams.get("expire")).toBe(expire.toISOString());
    expect(url.searchParams.get("urls")).toBe("/v2/account,/v2/account/wallet");
    expect(url.toString()).not.toContain(FAKE_KEY);
  });

  it("validates subtoken options before any request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = clientWith(fetchImpl);

    await expect(
      client.createSubtoken(FAKE_KEY, { permissions: [], expire: new Date() }),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      client.createSubtoken(FAKE_KEY, {
        permissions: ["account"],
        expire: "not-a-date",
      }),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(client.tokenInfo("")).rejects.toBeInstanceOf(RangeError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fetches account info", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, {
        id: "account-id",
        name: "Example.1234",
        age: 1000,
        world: 1001,
        guilds: [],
        guild_leader: [],
        created: "2012-08-28T00:00:00Z",
        access: ["GuildWars2"],
        commander: false,
        last_modified: "2026-01-01T00:00:00Z",
      }),
    );
    const client = clientWith(fetchImpl);

    const account = await client.account(FAKE_KEY);
    expect(account.name).toBe("Example.1234");
    expect(new URL(String(fetchImpl.mock.calls[0]?.[0])).pathname).toBe(
      "/v2/account",
    );
  });

  it("never leaks the API key into thrown errors", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(401, { text: `invalid access token ${FAKE_KEY}` }),
    );
    const client = clientWith(fetchImpl);

    for (const call of [
      () => client.tokenInfo(FAKE_KEY),
      () =>
        client.createSubtoken(FAKE_KEY, {
          permissions: ["account"],
          expire: new Date("2030-01-01T00:00:00.000Z"),
        }),
      () => client.account(FAKE_KEY),
    ]) {
      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Gw2HttpError);
      expect((error as Error).message).not.toContain(FAKE_KEY);
      expect(JSON.stringify(error)).not.toContain(FAKE_KEY);
    }
  });
});
