/**
 * Typed client for the gw2treasures.com API (https://api.gw2treasures.com),
 * a community database that carries data the official Guild Wars 2 API
 * does not: what containers can contain, and Mystic Forge recipes.
 *
 * Prefer the official Guild Wars 2 API wherever it provides the data
 * (it is the most up to date and performant source): items, prices,
 * recipes, and everything else it carries must come from the official
 * API / local database, never from gw2treasures. This client exists
 * only for the gap the official API leaves — it has no container
 * contents and no Mystic Forge recipes — so those two lookups, and
 * only those, go to gw2treasures.
 *
 * This is an optional, server-side-only integration. Every request needs
 * an application API key (register an app at
 * https://en.gw2treasures.com/dev/api); the key identifies this
 * application for rate limiting, it is not a player account key. When
 * `GW2TREASURES_API_KEY` is unset the feature is off:
 * {@link createTreasuresClientFromEnv} returns `null` and callers skip
 * the ingestion instead of failing.
 *
 * The key is sent as an `Authorization: Bearer` header only, never in a
 * URL, and is redacted from every error message. Never expose it to a
 * browser: construct this client on the server only.
 *
 * Container contents say what *can* come out of a container, labelled
 * `Guaranteed`, `Choice`, or `Chance`. They carry no drop probabilities,
 * so they list the presence of a drop but can never price a
 * container on their own; expected values still need measured average
 * yields from player research.
 */
import { z } from "zod";

import { redactSecrets } from "./errors.js";
import { DEFAULT_USER_AGENT } from "./http.js";
import { defaultSleep, type Sleep } from "./rate-limiter.js";

export const TREASURES_BASE_URL = "https://api.gw2treasures.com";

/** Bulk container-contents chunk size (live-verified safe range 200-250). */
export const MAX_TREASURES_IDS_PER_REQUEST = 200;

/** Environment variable holding the optional application API key. */
export const TREASURES_API_KEY_ENV = "GW2TREASURES_API_KEY";

/**
 * How a container content is awarded, per the documented schema:
 * `Guaranteed` always drops, `Choice` is picked from a choice chest,
 * `Chance` may or may not drop. None of these is a probability.
 */
export type TreasuresChance = "Chance" | "Choice" | "Guaranteed";

export type TreasuresContainerContent =
  | {
      type: "Item";
      /** Item ID of the possible drop. */
      id: number;
      /** Quantity awarded when this content drops. */
      quantity: number;
      chance: TreasuresChance;
    }
  | {
      type: "Currency";
      /** Currency ID (official API currency numbering). */
      id: number;
      /** Smallest amount awarded. */
      min: number;
      /** Largest amount awarded. */
      max: number;
    };

/** Contents of one container item (`/items/bulk/container-contents`). */
export interface TreasuresContainerContents {
  /** Container item ID. */
  id: number;
  contents: TreasuresContainerContent[];
}

export interface TreasuresForgeIngredient {
  itemId: number;
  quantity: number;
}

/**
 * One Mystic Forge recipe that produces an item
 * (`/items/:id/mystic-forge`), normalized to the fields the cross-check
 * relies on. The endpoint's response shape is not documented on the
 * developer page, so parsing is deliberately tolerant (see
 * {@link normalizeForgeRecipe}); unrecognized fields are dropped rather
 * than failing the lookup.
 */
export interface TreasuresForgeRecipe {
  outputItemId: number;
  /** Items produced, when the response states a fixed quantity. */
  outputQuantity?: number;
  /** Smallest yield, when the response states a range instead. */
  outputMin?: number;
  /** Largest yield, when the response states a range instead. */
  outputMax?: number;
  ingredients: TreasuresForgeIngredient[];
}

export interface TreasuresBulkResult<T> {
  /** Objects the API returned, in API order. */
  items: T[];
  /** Requested IDs with no returned object, in request order. */
  missingIds: number[];
}

export interface Gw2TreasuresClientOptions {
  /**
   * Application API key. Required: construct via
   * {@link createTreasuresClientFromEnv} when the key may be absent.
   */
  apiKey: string;
  /** API origin. Default `https://api.gw2treasures.com`. */
  baseUrl?: string;
  /** `User-Agent` header identifying this app. */
  userAgent?: string;
  /** Fetch implementation, injectable for tests. Defaults to global fetch. */
  fetch?: typeof fetch;
  /** Per-request timeout in milliseconds. Default 15_000. */
  timeoutMs?: number;
  /**
   * Retries after the first attempt for 429, 5xx, network errors, and
   * timeouts. Other 4xx responses are never retried. Default 2.
   */
  maxRetries?: number;
  /** First backoff delay; doubles per retry. Default 250ms. */
  retryBaseDelayMs?: number;
  /** Sleep used for backoff; injectable for tests. */
  sleep?: Sleep;
  /** Random source for backoff jitter, injectable for tests. */
  random?: () => number;
}

/** Base class for every error this client throws deliberately. */
export class Gw2TreasuresError extends Error {
  /** API path the failing request targeted. */
  readonly endpoint: string;

  constructor(message: string, endpoint: string) {
    super(message);
    this.name = new.target.name;
    this.endpoint = endpoint;
  }
}

/** The API answered with a non-success HTTP status. */
export class Gw2TreasuresHttpError extends Gw2TreasuresError {
  readonly status: number;

  constructor(endpoint: string, status: number, apiText?: string) {
    super(
      `gw2treasures request to ${endpoint} failed with HTTP ${status}` +
        (apiText ? `: ${apiText}` : ""),
      endpoint,
    );
    this.status = status;
  }
}

/** A request exceeded the configured per-request timeout. */
export class Gw2TreasuresTimeoutError extends Gw2TreasuresError {
  readonly timeoutMs: number;

  constructor(endpoint: string, timeoutMs: number) {
    super(
      `gw2treasures request to ${endpoint} timed out after ${timeoutMs}ms`,
      endpoint,
    );
    this.timeoutMs = timeoutMs;
  }
}

/** The request never produced an HTTP response (DNS, TLS, reset, ...). */
export class Gw2TreasuresNetworkError extends Gw2TreasuresError {
  constructor(endpoint: string, causeMessage: string) {
    super(
      `gw2treasures request to ${endpoint} failed before a response was ` +
        `received: ${causeMessage}`,
      endpoint,
    );
  }
}

/**
 * A success response did not match the expected shape. The message
 * carries an issue summary (paths and expected types) but never payload
 * values or the API key.
 */
export class Gw2TreasuresValidationError extends Gw2TreasuresError {
  readonly issues: string;

  constructor(endpoint: string, issues: string) {
    super(
      `gw2treasures response from ${endpoint} failed validation: ${issues}`,
      endpoint,
    );
    this.issues = issues;
  }
}

const id = z.number().int();
const loose = z.looseObject;

// Documented schema: https://en.gw2treasures.com/dev/api
// (`GET /items/bulk/container-contents`). Unknown extra fields pass
// through untouched, matching the official-API schemas in schemas.ts.
const containerContentSchema = z.discriminatedUnion("type", [
  loose({
    type: z.literal("Item"),
    id,
    quantity: id,
    chance: z.enum(["Chance", "Choice", "Guaranteed"]),
  }),
  loose({
    type: z.literal("Currency"),
    id,
    min: id,
    max: id,
  }),
]);

const containerContentsSchema = z.array(
  loose({
    id,
    contents: z.array(containerContentSchema),
  }),
);

// The mystic-forge response shape is undocumented, so validate only
// that it is a list of objects and normalize defensively below.
const forgeRecipesSchema = z.array(z.looseObject({}));
const itemIdsSchema = z.array(id);

/** True when an application API key is configured in `env`. */
export function isTreasuresConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const key = env[TREASURES_API_KEY_ENV];
  return typeof key === "string" && key.trim() !== "";
}

/**
 * Build a client from `GW2TREASURES_API_KEY`, or return `null` when the
 * variable is unset or blank (feature off). Server-side only: the key
 * must never reach a browser bundle or a rendered page.
 */
export function createTreasuresClientFromEnv(
  env: Record<string, string | undefined> = process.env,
  options: Omit<Gw2TreasuresClientOptions, "apiKey"> = {},
): Gw2TreasuresClient | null {
  const apiKey = env[TREASURES_API_KEY_ENV]?.trim();
  if (!apiKey) {
    return null;
  }
  return new Gw2TreasuresClient({ ...options, apiKey });
}

export class Gw2TreasuresClient {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #userAgent: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;
  readonly #maxRetries: number;
  readonly #retryBaseDelayMs: number;
  readonly #sleep: Sleep;
  readonly #random: () => number;

  constructor(options: Gw2TreasuresClientOptions) {
    if (typeof options.apiKey !== "string" || options.apiKey.trim() === "") {
      throw new RangeError(
        "apiKey must be a non-empty string; use " +
          "createTreasuresClientFromEnv() when the key may be absent",
      );
    }
    this.#apiKey = options.apiKey.trim();
    const baseUrl = options.baseUrl ?? TREASURES_BASE_URL;
    let end = baseUrl.length;
    while (end > 0 && baseUrl[end - 1] === "/") end--;
    this.#baseUrl = baseUrl.slice(0, end);
    this.#userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#maxRetries = options.maxRetries ?? 2;
    this.#retryBaseDelayMs = options.retryBaseDelayMs ?? 250;
    this.#sleep = options.sleep ?? defaultSleep;
    this.#random = options.random ?? Math.random;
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
  }

  /**
   * Item IDs that have Mystic Forge recipes (`GET /items?mystic-forge=true`),
   * used to enumerate forge outputs without wiki name resolution.
   */
  async mysticForgeItemIds(
    options: { signal?: AbortSignal } = {},
  ): Promise<number[]> {
    return this.#itemIds("mystic-forge", options.signal);
  }

  /**
   * Item IDs that have container contents
   * (`GET /items?container-contents=true`).
   */
  async containerItemIds(
    options: { signal?: AbortSignal } = {},
  ): Promise<number[]> {
    return this.#itemIds("container-contents", options.signal);
  }

  /** Filtered item IDs; a 404 means no matches, i.e. an empty list. */
  async #itemIds(
    filter: "mystic-forge" | "container-contents",
    signal: AbortSignal | undefined,
  ): Promise<number[]> {
    try {
      return await this.#request("/items", itemIdsSchema, {
        query: { [filter]: "true" },
        signal,
      });
    } catch (error) {
      if (error instanceof Gw2TreasuresHttpError && error.status === 404) {
        return [];
      }
      throw error;
    }
  }

  /**
   * Contents of container items, chunked at 200 IDs per request
   * (`GET /items/bulk/container-contents?ids=...`). IDs the API does
   * not return (unknown item, or no recorded contents) are reported as
   * `missingIds` instead of failing the batch, mirroring the official
   * client's bulk semantics.
   */
  async containerContents(
    ids: readonly number[],
    options: { signal?: AbortSignal } = {},
  ): Promise<TreasuresBulkResult<TreasuresContainerContents>> {
    for (const itemId of ids) {
      assertPositiveInteger(itemId, "id");
    }
    const uniqueIds = [...new Set(ids)];
    const items: TreasuresContainerContents[] = [];
    for (
      let start = 0;
      start < uniqueIds.length;
      start += MAX_TREASURES_IDS_PER_REQUEST
    ) {
      const chunk = uniqueIds.slice(
        start,
        start + MAX_TREASURES_IDS_PER_REQUEST,
      );
      const path = "/items/bulk/container-contents";
      try {
        const data = await this.#request(path, containerContentsSchema, {
          query: { ids: chunk.join(",") },
          signal: options.signal,
        });
        items.push(...(data as TreasuresContainerContents[]));
      } catch (error) {
        // A chunk with no known containers may 404 as a whole; for a
        // bulk lookup that means "all missing", not a failure.
        if (error instanceof Gw2TreasuresHttpError && error.status === 404) {
          continue;
        }
        throw error;
      }
    }
    const returnedIds = new Set(items.map((item) => item.id));
    return {
      items,
      missingIds: uniqueIds.filter((itemId) => !returnedIds.has(itemId)),
    };
  }

  /**
   * Mystic Forge recipes that can craft `itemId`
   * (`GET /items/:id/mystic-forge`). An item with no known forge recipe
   * (HTTP 404) returns an empty list rather than throwing, so callers
   * can cross-check a whole catalog without special-casing.
   */
  async mysticForgeRecipes(
    itemId: number,
    options: { signal?: AbortSignal } = {},
  ): Promise<TreasuresForgeRecipe[]> {
    assertPositiveInteger(itemId, "itemId");
    const path = `/items/${itemId}/mystic-forge`;
    let data: Record<string, unknown>[];
    try {
      data = await this.#request(path, forgeRecipesSchema, {
        signal: options.signal,
      });
    } catch (error) {
      if (error instanceof Gw2TreasuresHttpError && error.status === 404) {
        return [];
      }
      throw error;
    }
    return data
      .map((recipe) => normalizeForgeRecipe(recipe, itemId))
      .filter((recipe): recipe is TreasuresForgeRecipe => recipe !== null);
  }

  async #request<T>(
    path: string,
    schema: z.ZodType<T>,
    options: {
      query?: Record<string, string>;
      signal?: AbortSignal | undefined;
    },
  ): Promise<T> {
    const url = new URL(`${this.#baseUrl}${path}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      url.searchParams.set(key, value);
    }

    for (let attempt = 0; ; attempt++) {
      if (options.signal?.aborted) {
        throw options.signal.reason;
      }

      let response: Response;
      try {
        response = await this.#fetchOnce(url.toString(), path, options.signal);
      } catch (error) {
        if (options.signal?.aborted) {
          throw options.signal.reason;
        }
        const failure =
          error instanceof Gw2TreasuresTimeoutError
            ? error
            : new Gw2TreasuresNetworkError(
                path,
                redactSecrets(
                  error instanceof Error ? error.message : String(error),
                  [this.#apiKey],
                ),
              );
        if (attempt >= this.#maxRetries) {
          throw failure;
        }
        await this.#sleep(this.#backoffMs(attempt));
        continue;
      }

      if (response.status === 200 || response.status === 206) {
        return this.#parseBody(path, schema, response);
      }

      const apiText = await this.#readApiText(response);
      const failure = new Gw2TreasuresHttpError(path, response.status, apiText);
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= this.#maxRetries) {
        throw failure;
      }
      await this.#sleep(
        retryAfterMs(response.headers) ?? this.#backoffMs(attempt),
      );
    }
  }

  async #fetchOnce(
    url: string,
    path: string,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.#timeoutMs);
    const onCallerAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", onCallerAbort, { once: true });

    try {
      return await this.#fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${this.#apiKey}`,
          "User-Agent": this.#userAgent,
        },
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut && !signal?.aborted) {
        throw new Gw2TreasuresTimeoutError(path, this.#timeoutMs);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCallerAbort);
    }
  }

  async #parseBody<T>(
    path: string,
    schema: z.ZodType<T>,
    response: Response,
  ): Promise<T> {
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new Gw2TreasuresValidationError(
        path,
        "response body was not valid JSON",
      );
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
      throw new Gw2TreasuresValidationError(
        path,
        redactSecrets(issues + more, [this.#apiKey]),
      );
    }
    return result.data;
  }

  /** Extract an error body's message field, redacted and truncated. */
  async #readApiText(response: Response): Promise<string | undefined> {
    try {
      const body: unknown = await response.json();
      if (typeof body === "object" && body !== null) {
        for (const field of ["text", "message", "error"] as const) {
          const value = (body as Record<string, unknown>)[field];
          if (typeof value === "string" && value !== "") {
            return redactSecrets(value, [this.#apiKey]).slice(0, 200);
          }
        }
      }
    } catch {
      // Non-JSON error body: the status alone identifies the failure.
    }
    return undefined;
  }

  /** Exponential backoff with equal jitter: half fixed, half random. */
  #backoffMs(attempt: number): number {
    const capped = Math.min(30_000, this.#retryBaseDelayMs * 2 ** attempt);
    return capped / 2 + this.#random() * (capped / 2);
  }
}

/**
 * Normalize one undocumented mystic-forge recipe object. Accepts the
 * field spellings a JSON API plausibly uses (`id`/`itemId`/`item_id`,
 * `quantity`/`count`, nested `item: { id }`, and so on) and returns
 * `null` for entries with no recognizable ingredients, so a shape
 * change degrades to "no recipes to cross-check" instead of a crash.
 * The output defaults to the requested item: the endpoint is already
 * scoped to recipes that craft it.
 */
export function normalizeForgeRecipe(
  raw: Record<string, unknown>,
  requestedItemId: number,
): TreasuresForgeRecipe | null {
  const rawIngredients = firstArray(raw, ["ingredients", "inputs"]);
  if (!rawIngredients) {
    return null;
  }
  const ingredients: TreasuresForgeIngredient[] = [];
  for (const entry of rawIngredients) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const ingredient = entry as Record<string, unknown>;
    const nestedItem =
      typeof ingredient.item === "object" && ingredient.item !== null
        ? (ingredient.item as Record<string, unknown>)
        : undefined;
    const itemId =
      firstInt(ingredient, ["itemId", "item_id", "id"]) ??
      (nestedItem ? firstInt(nestedItem, ["id", "itemId"]) : undefined);
    if (itemId === undefined || itemId <= 0) {
      continue;
    }
    const quantity = firstInt(ingredient, ["quantity", "count", "amount"]) ?? 1;
    ingredients.push({ itemId, quantity: Math.max(1, quantity) });
  }
  if (ingredients.length === 0) {
    return null;
  }

  const output =
    typeof raw.output === "object" && raw.output !== null
      ? (raw.output as Record<string, unknown>)
      : undefined;
  const outputItemId =
    firstInt(raw, ["outputItemId", "output_item_id", "resultItemId"]) ??
    (output ? firstInt(output, ["itemId", "item_id", "id"]) : undefined) ??
    requestedItemId;
  const outputQuantity =
    firstInt(raw, ["outputQuantity", "output_quantity", "outputCount"]) ??
    (output ? firstInt(output, ["quantity", "count"]) : undefined);
  const outputMin =
    firstInt(raw, ["outputMin", "minQuantity", "min"]) ??
    (output ? firstInt(output, ["min"]) : undefined);
  const outputMax =
    firstInt(raw, ["outputMax", "maxQuantity", "max"]) ??
    (output ? firstInt(output, ["max"]) : undefined);

  return {
    outputItemId,
    ...(outputQuantity !== undefined ? { outputQuantity } : {}),
    ...(outputMin !== undefined ? { outputMin } : {}),
    ...(outputMax !== undefined ? { outputMax } : {}),
    ingredients,
  };
}

function firstArray(
  record: Record<string, unknown>,
  fields: readonly string[],
): unknown[] | undefined {
  for (const field of fields) {
    const value = record[field];
    if (Array.isArray(value)) {
      return value;
    }
  }
  return undefined;
}

function firstInt(
  record: Record<string, unknown>,
  fields: readonly string[],
): number | undefined {
  for (const field of fields) {
    const value = record[field];
    if (typeof value === "number" && Number.isInteger(value)) {
      return value;
    }
  }
  return undefined;
}

function retryAfterMs(headers: Headers): number | undefined {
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
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
}
