import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  Gw2HttpError,
  Gw2NetworkError,
  Gw2RateLimitError,
  Gw2TimeoutError,
  Gw2ValidationError,
} from "./errors.js";
import { Gw2HttpClient, PINNED_SCHEMA_VERSION } from "./http.js";
import { fakeClock, jsonResponse } from "./test-utils.js";

const buildSchema = z.looseObject({ id: z.number() });
const FAKE_KEY = "TEST-KEY-not-a-real-secret";

function clientWith(
  fetchImpl: typeof fetch,
  overrides: ConstructorParameters<typeof Gw2HttpClient>[0] = {},
): { client: Gw2HttpClient; sleeps: number[] } {
  const clock = fakeClock();
  const client = new Gw2HttpClient({
    fetch: fetchImpl,
    rateLimiter: false,
    now: clock.now,
    sleep: clock.sleep,
    random: () => 0, // deterministic backoff: half the capped delay
    ...overrides,
  });
  return { client, sleeps: clock.sleeps };
}

describe("Gw2HttpClient request shape", () => {
  it("sends the pinned schema version, user agent, and accept header", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, { id: 1 }),
    );
    const { client } = clientWith(fetchImpl);

    const { data, status } = await client.request("/v2/build", buildSchema);
    expect(data.id).toBe(1);
    expect(status).toBe(200);

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    const parsed = new URL(String(url));
    expect(parsed.origin).toBe("https://api.guildwars2.com");
    expect(parsed.pathname).toBe("/v2/build");
    expect(parsed.searchParams.get("v")).toBe(PINNED_SCHEMA_VERSION);
    const headers = init?.headers as Record<string, string>;
    expect(headers["User-Agent"]).toContain("gw2-tools");
    expect(headers.Accept).toBe("application/json");
    expect(headers.Authorization).toBeUndefined();
  });

  it("allows overriding the schema version", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, { id: 1 }),
    );
    const { client } = clientWith(fetchImpl, { schemaVersion: "latest" });

    await client.request("/v2/build", buildSchema);
    const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(url.searchParams.get("v")).toBe("latest");
  });

  it("sends the per-call API key as a bearer header, never in the URL", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, { id: 1 }),
    );
    const { client } = clientWith(fetchImpl);

    await client.request("/v2/tokeninfo", buildSchema, { apiKey: FAKE_KEY });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).not.toContain(FAKE_KEY);
    const headers = init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${FAKE_KEY}`);
  });
});

describe("Gw2HttpClient retries", () => {
  it("retries 5xx with exponential backoff, then succeeds", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(503, { text: "unavailable" }))
      .mockResolvedValueOnce(jsonResponse(500, { text: "boom" }))
      .mockResolvedValueOnce(jsonResponse(200, { id: 7 }));
    const { client, sleeps } = clientWith(fetchImpl);

    const { data } = await client.request("/v2/build", buildSchema);
    expect(data.id).toBe(7);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    // Base 250ms doubling, equal jitter with random()=0 halves each delay.
    expect(sleeps).toEqual([125, 250]);
  });

  it("honours Retry-After on 429 instead of backoff", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          429,
          { text: "too many requests" },
          { "Retry-After": "7" },
        ),
      )
      .mockResolvedValueOnce(jsonResponse(200, { id: 7 }));
    const { client, sleeps } = clientWith(fetchImpl);

    await client.request("/v2/build", buildSchema);
    expect(sleeps).toEqual([7000]);
  });

  it("throws Gw2RateLimitError when 429 persists through retries", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(429, { text: "too many requests" }, { "Retry-After": "2" }),
    );
    const { client } = clientWith(fetchImpl, { maxRetries: 2 });

    const error = await client
      .request("/v2/build", buildSchema)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Gw2RateLimitError);
    expect((error as Gw2RateLimitError).status).toBe(429);
    expect((error as Gw2RateLimitError).retryAfterMs).toBe(2000);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("does not retry other 4xx responses", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(400, { text: "bad request" }),
    );
    const { client, sleeps } = clientWith(fetchImpl);

    const error = await client
      .request("/v2/build", buildSchema)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Gw2HttpError);
    expect(error).not.toBeInstanceOf(Gw2RateLimitError);
    expect((error as Gw2HttpError).status).toBe(400);
    expect((error as Gw2HttpError).apiText).toBe("bad request");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it("retries network errors, then throws Gw2NetworkError", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    const { client, sleeps } = clientWith(fetchImpl, { maxRetries: 2 });

    const error = await client
      .request("/v2/build", buildSchema)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Gw2NetworkError);
    expect((error as Error).message).toContain("fetch failed");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([125, 250]);
  });

  it("gates every attempt through the rate limiter", async () => {
    const acquire = vi.fn(async () => undefined);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(500, { text: "boom" }))
      .mockResolvedValueOnce(jsonResponse(200, { id: 7 }));
    const { client } = clientWith(fetchImpl, { rateLimiter: { acquire } });

    await client.request("/v2/build", buildSchema);
    expect(acquire).toHaveBeenCalledTimes(2);
  });
});

describe("Gw2HttpClient timeout and validation", () => {
  it("aborts a hung request at the timeout and throws Gw2TimeoutError", async () => {
    let observedSignal: AbortSignal | undefined;
    const fetchImpl = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          observedSignal = init?.signal ?? undefined;
          observedSignal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const { client } = clientWith(fetchImpl, {
      timeoutMs: 10,
      maxRetries: 0,
    });

    const error = await client
      .request("/v2/build", buildSchema)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Gw2TimeoutError);
    expect((error as Gw2TimeoutError).timeoutMs).toBe(10);
    expect(observedSignal?.aborted).toBe(true);
  });

  it("throws Gw2ValidationError with an issue summary on schema mismatch", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, { id: "not-a-number" }),
    );
    const { client } = clientWith(fetchImpl);

    const error = await client
      .request("/v2/build", buildSchema)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Gw2ValidationError);
    expect((error as Error).message).toContain("/v2/build");
    expect((error as Error).message).toContain("id:");
    expect(fetchImpl).toHaveBeenCalledTimes(1); // validation is not retried
  });

  it("throws Gw2ValidationError on a non-JSON success body", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response("<html>nope</html>", { status: 200 }),
    );
    const { client } = clientWith(fetchImpl);

    await expect(
      client.request("/v2/build", buildSchema),
    ).rejects.toBeInstanceOf(Gw2ValidationError);
  });
});

describe("Gw2HttpClient secret redaction", () => {
  it("redacts the API key from HTTP error messages", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(401, { text: `invalid key ${FAKE_KEY}` }),
    );
    const { client } = clientWith(fetchImpl);

    const error = await client
      .request("/v2/tokeninfo", buildSchema, { apiKey: FAKE_KEY })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Gw2HttpError);
    expect((error as Error).message).not.toContain(FAKE_KEY);
    expect((error as Gw2HttpError).apiText).not.toContain(FAKE_KEY);
    expect((error as Error).message).toContain("[redacted]");
  });

  it("redacts the API key from network error messages", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError(`request with ${FAKE_KEY} failed`);
    });
    const { client } = clientWith(fetchImpl, { maxRetries: 0 });

    const error = await client
      .request("/v2/tokeninfo", buildSchema, { apiKey: FAKE_KEY })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Gw2NetworkError);
    expect((error as Error).message).not.toContain(FAKE_KEY);
  });
});
