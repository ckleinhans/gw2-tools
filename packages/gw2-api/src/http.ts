/**
 * Low-level HTTP core for the GW2 API: schema-version pinning, rate
 * limiting, retries with backoff, per-request timeout, per-call auth, and
 * zod validation at the boundary. Endpoint methods live in `client.ts`;
 * this layer is exported as an escape hatch for endpoints without a typed
 * wrapper yet.
 */
import type { KnownSchemaVersion } from "@gw2api/types/schema";
import type { z } from "zod";

import {
  Gw2HttpError,
  Gw2NetworkError,
  Gw2RateLimitError,
  Gw2TimeoutError,
  Gw2ValidationError,
  redactSecrets,
} from "./errors.js";
import {
  TokenBucketRateLimiter,
  defaultSleep,
  type RateLimiter,
  type Sleep,
} from "./rate-limiter.js";

/**
 * Pinned GW2 API schema version, sent as the `v` query parameter on every
 * request.
 *
 * Pinning matters: without `v`, the API serves its newest schema, and a
 * schema change (e.g. the 2022-03-09 recipe ingredient reshaping) can alter
 * payloads under a running worker with no deploy on our side. Pinning makes
 * schema upgrades a deliberate code change, reviewed against the
 * `@gw2api/types` types for that version. This is the latest schema version
 * known to `@gw2api/types`.
 */
export const PINNED_SCHEMA_VERSION =
  "2022-03-23T19:00:00.000Z" satisfies KnownSchemaVersion;

export const DEFAULT_BASE_URL = "https://api.guildwars2.com";
export const DEFAULT_USER_AGENT =
  "gw2-tools/0.1 (+https://github.com/ckleinhans/gw2-tools)";

/** Strip trailing slashes from a base URL without a regex. */
export function trimTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}

export interface Gw2HttpClientOptions {
  /** API origin. Default `https://api.guildwars2.com`. */
  baseUrl?: string;
  /**
   * Schema version sent as `v=`. Default {@link PINNED_SCHEMA_VERSION};
   * override only together with a review of the payload changes.
   */
  schemaVersion?: string;
  /** `User-Agent` header identifying this app to ArenaNet. */
  userAgent?: string;
  /** Fetch implementation, injectable for tests. Defaults to global fetch. */
  fetch?: typeof fetch;
  /**
   * Rate limiter gating every request attempt (retries included). Pass a
   * custom limiter, or `false` to disable limiting entirely (not
   * recommended against the real API). By default a token bucket at
   * `requestsPerMinute` is used.
   */
  rateLimiter?: RateLimiter | false;
  /** Token-bucket rate when no custom limiter is given. Default 300/min. */
  requestsPerMinute?: number;
  /** Per-request timeout in milliseconds. Default 15_000. */
  timeoutMs?: number;
  /**
   * Retries after the first attempt for 429, 5xx, network errors, and
   * timeouts. Other 4xx responses are never retried. Default 3.
   */
  maxRetries?: number;
  /** First backoff delay; doubles per retry. Default 250ms. */
  retryBaseDelayMs?: number;
  /** Backoff ceiling (server `Retry-After` is always honoured in full). */
  retryMaxDelayMs?: number;
  /** Clock, injectable for tests. */
  now?: () => number;
  /** Sleep used for backoff and the default limiter; injectable for tests. */
  sleep?: Sleep;
  /** Random source for backoff jitter, injectable for tests. */
  random?: () => number;
}

export interface Gw2RequestOptions {
  /**
   * API key for this call only. Sent as `Authorization: Bearer <key>`,
   * never stored on the client, never placed in a URL, and redacted from
   * every error message.
   */
  apiKey?: string;
  /** Caller cancellation signal, combined with the request timeout. */
  signal?: AbortSignal;
}

export interface Gw2HttpResponse<T> {
  data: T;
  /** 200, or 206 when a bulk request partially matched (see client.ts). */
  status: number;
  headers: Headers;
}

type QueryValue = string | number | undefined;

export class Gw2HttpClient {
  readonly #baseUrl: string;
  readonly #schemaVersion: string;
  readonly #userAgent: string;
  readonly #fetch: typeof fetch;
  readonly #rateLimiter: RateLimiter | undefined;
  readonly #timeoutMs: number;
  readonly #maxRetries: number;
  readonly #retryBaseDelayMs: number;
  readonly #retryMaxDelayMs: number;
  readonly #now: () => number;
  readonly #sleep: Sleep;
  readonly #random: () => number;

  constructor(options: Gw2HttpClientOptions = {}) {
    this.#baseUrl = trimTrailingSlashes(
      options.baseUrl ?? DEFAULT_BASE_URL,
    );
    this.#schemaVersion = options.schemaVersion ?? PINNED_SCHEMA_VERSION;
    this.#userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#now = options.now ?? Date.now;
    this.#sleep = options.sleep ?? defaultSleep;
    this.#random = options.random ?? Math.random;
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#maxRetries = options.maxRetries ?? 3;
    this.#retryBaseDelayMs = options.retryBaseDelayMs ?? 250;
    this.#retryMaxDelayMs = options.retryMaxDelayMs ?? 30_000;
    if (this.#timeoutMs <= 0) {
      throw new RangeError(
        `timeoutMs must be positive, got ${this.#timeoutMs}`,
      );
    }
    if (!Number.isInteger(this.#maxRetries) || this.#maxRetries < 0) {
      throw new RangeError(
        `maxRetries must be a non-negative integer, got ${this.#maxRetries}`,
      );
    }
    this.#rateLimiter =
      options.rateLimiter === false
        ? undefined
        : (options.rateLimiter ??
          new TokenBucketRateLimiter({
            ...(options.requestsPerMinute !== undefined
              ? { requestsPerMinute: options.requestsPerMinute }
              : {}),
            now: this.#now,
            sleep: this.#sleep,
          }));
  }

  /**
   * GET `path` (e.g. `/v2/items`) with query parameters, validate the JSON
   * body against `schema`, and return it with status and headers.
   */
  async request<T>(
    path: string,
    schema: z.ZodType<T>,
    options: Gw2RequestOptions & {
      query?: Record<string, QueryValue>;
    } = {},
  ): Promise<Gw2HttpResponse<T>> {
    const url = this.#buildUrl(path, options.query);
    let lastError: Gw2HttpError | Gw2NetworkError | Gw2TimeoutError;

    for (let attempt = 0; ; attempt++) {
      if (options.signal?.aborted) {
        throw options.signal.reason;
      }
      await this.#rateLimiter?.acquire();

      let response: Response;
      try {
        response = await this.#fetchOnce(url, options);
      } catch (error) {
        if (options.signal?.aborted) {
          throw options.signal.reason;
        }
        lastError =
          error instanceof Gw2TimeoutError
            ? error
            : new Gw2NetworkError(
                path,
                redactSecrets(
                  error instanceof Error ? error.message : String(error),
                  [options.apiKey],
                ),
              );
        if (attempt >= this.#maxRetries) {
          throw lastError;
        }
        await this.#sleep(this.#backoffMs(attempt));
        continue;
      }

      if (response.status === 200 || response.status === 206) {
        return {
          data: await this.#parseBody(path, schema, response, options.apiKey),
          status: response.status,
          headers: response.headers,
        };
      }

      const apiText = await this.#readApiText(response, options.apiKey);
      const retryAfterMs = this.#retryAfterMs(response.headers);
      lastError =
        response.status === 429
          ? new Gw2RateLimitError(path, apiText, retryAfterMs)
          : new Gw2HttpError(path, response.status, apiText);

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= this.#maxRetries) {
        throw lastError;
      }
      await this.#sleep(retryAfterMs ?? this.#backoffMs(attempt));
    }
  }

  #buildUrl(path: string, query?: Record<string, QueryValue>): string {
    const url = new URL(`${this.#baseUrl}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
    url.searchParams.set("v", this.#schemaVersion);
    return url.toString();
  }

  async #fetchOnce(url: string, options: Gw2RequestOptions): Promise<Response> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.#timeoutMs);
    const onCallerAbort = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener("abort", onCallerAbort, { once: true });

    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": this.#userAgent,
    };
    if (options.apiKey) {
      headers.Authorization = `Bearer ${options.apiKey}`;
    }

    try {
      return await this.#fetch(url, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut && !options.signal?.aborted) {
        // Endpoint path only: the full URL must not leak into errors, and
        // the path is what identifies the failing call anyway.
        throw new Gw2TimeoutError(new URL(url).pathname, this.#timeoutMs);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onCallerAbort);
    }
  }

  async #parseBody<T>(
    path: string,
    schema: z.ZodType<T>,
    response: Response,
    apiKey: string | undefined,
  ): Promise<T> {
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new Gw2ValidationError(path, "response body was not valid JSON");
    }
    const result = schema.safeParse(json);
    if (!result.success) {
      const issues = result.error.issues
        .slice(0, 5)
        .map((issue) => {
          const where = issue.path.length > 0 ? issue.path.join(".") : "(root)";
          return `${where}: ${issue.message}`;
        })
        .join("; ");
      const more =
        result.error.issues.length > 5
          ? `; and ${result.error.issues.length - 5} more issue(s)`
          : "";
      throw new Gw2ValidationError(
        path,
        redactSecrets(issues + more, [apiKey]),
      );
    }
    return result.data;
  }

  /** Extract the API's `{ "text": ... }` error message, redacted/truncated. */
  async #readApiText(
    response: Response,
    apiKey: string | undefined,
  ): Promise<string | undefined> {
    try {
      const body: unknown = await response.json();
      if (
        typeof body === "object" &&
        body !== null &&
        "text" in body &&
        typeof body.text === "string"
      ) {
        return redactSecrets(body.text, [apiKey]).slice(0, 200);
      }
    } catch {
      // Non-JSON error body: the status alone identifies the failure.
    }
    return undefined;
  }

  /** Parse `Retry-After` (delta-seconds or HTTP-date) into milliseconds. */
  #retryAfterMs(headers: Headers): number | undefined {
    const header = headers.get("retry-after");
    if (!header) {
      return undefined;
    }
    const seconds = Number(header);
    if (Number.isFinite(seconds)) {
      return Math.max(0, seconds * 1000);
    }
    const dateMs = Date.parse(header);
    if (!Number.isNaN(dateMs)) {
      return Math.max(0, dateMs - this.#now());
    }
    return undefined;
  }

  /** Exponential backoff with equal jitter: half fixed, half random. */
  #backoffMs(attempt: number): number {
    const capped = Math.min(
      this.#retryMaxDelayMs,
      this.#retryBaseDelayMs * 2 ** attempt,
    );
    return capped / 2 + this.#random() * (capped / 2);
  }
}
