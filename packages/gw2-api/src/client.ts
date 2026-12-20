/**
 * Typed endpoint methods for the GW2 API, built on {@link Gw2HttpClient}.
 *
 * Bulk methods chunk IDs at the API's 200-per-request limit and report
 * IDs the API did not return (HTTP 206 partial content, or 404 when a
 * whole chunk is unknown) as `missingIds` instead of failing: items,
 * recipes, and prices routinely reference IDs that no longer resolve.
 */
import type { z } from "zod";

import { Gw2HttpError } from "./errors.js";
import {
  Gw2HttpClient,
  type Gw2HttpClientOptions,
  type Gw2RequestOptions,
} from "./http.js";
import {
  buildSchema,
  currencySchema,
  exchangeSchema,
  idListSchema,
  itemSchema,
  listingSchema,
  priceSchema,
  recipeSchema,
  type Gw2Build,
  type Gw2Currency,
  type Gw2Exchange,
  type Gw2Item,
  type Gw2Listing,
  type Gw2Price,
  type Gw2Recipe,
} from "./schemas.js";

/** The API accepts at most 200 IDs per bulk request. */
export const MAX_IDS_PER_REQUEST = 200;

export interface BulkResult<T> {
  /** Objects the API returned, in API order. */
  items: T[];
  /** Requested IDs with no returned object, in request order. */
  missingIds: number[];
}

export interface PageResult<T> {
  items: T[];
  /** Zero-based page index that was requested. */
  page: number;
  pageSize: number;
  /** Total pages available (`X-Page-Total`), when the API sent it. */
  pageTotal: number | undefined;
  /** Total results across all pages (`X-Result-Total`), when sent. */
  resultTotal: number | undefined;
  /** Results on this page (`X-Result-Count`), when sent. */
  resultCount: number | undefined;
}

export interface PageOptions extends Gw2RequestOptions {
  /** Zero-based page index. Default 0. */
  page?: number;
  /** Page size, 1-200. Default 200. */
  pageSize?: number;
}

export class Gw2ApiClient {
  readonly #http: Gw2HttpClient;

  constructor(options: Gw2HttpClientOptions = {}) {
    this.#http = new Gw2HttpClient(options);
  }

  /** Low-level HTTP core, for endpoints without a typed wrapper yet. */
  get http(): Gw2HttpClient {
    return this.#http;
  }

  /** Current game build (`/v2/build`); cheap liveness/change check. */
  async build(options: Gw2RequestOptions = {}): Promise<Gw2Build> {
    const { data } = await this.#http.request(
      "/v2/build",
      buildSchema,
      options,
    );
    return data;
  }

  /** All item IDs (`/v2/items` without parameters). */
  itemIds(options: Gw2RequestOptions = {}): Promise<number[]> {
    return this.#ids("/v2/items", options);
  }

  /** Items by ID, chunked at 200/request (`/v2/items?ids=...`). */
  items(
    ids: readonly number[],
    options: Gw2RequestOptions = {},
  ): Promise<BulkResult<Gw2Item>> {
    return this.#bulk("/v2/items", itemSchema, ids, options);
  }

  itemsPage(options: PageOptions = {}): Promise<PageResult<Gw2Item>> {
    return this.#page("/v2/items", itemSchema, options);
  }

  /** All recipe IDs (`/v2/recipes`). */
  recipeIds(options: Gw2RequestOptions = {}): Promise<number[]> {
    return this.#ids("/v2/recipes", options);
  }

  /** Recipes by ID, chunked at 200/request (`/v2/recipes?ids=...`). */
  recipes(
    ids: readonly number[],
    options: Gw2RequestOptions = {},
  ): Promise<BulkResult<Gw2Recipe>> {
    return this.#bulk("/v2/recipes", recipeSchema, ids, options);
  }

  recipesPage(options: PageOptions = {}): Promise<PageResult<Gw2Recipe>> {
    return this.#page("/v2/recipes", recipeSchema, options);
  }

  /** Item IDs with trading-post prices (`/v2/commerce/prices`). */
  priceIds(options: Gw2RequestOptions = {}): Promise<number[]> {
    return this.#ids("/v2/commerce/prices", options);
  }

  /** Price summaries by item ID (`/v2/commerce/prices?ids=...`). */
  prices(
    ids: readonly number[],
    options: Gw2RequestOptions = {},
  ): Promise<BulkResult<Gw2Price>> {
    return this.#bulk("/v2/commerce/prices", priceSchema, ids, options);
  }

  pricesPage(options: PageOptions = {}): Promise<PageResult<Gw2Price>> {
    return this.#page("/v2/commerce/prices", priceSchema, options);
  }

  /** Item IDs with trading-post listings (`/v2/commerce/listings`). */
  listingIds(options: Gw2RequestOptions = {}): Promise<number[]> {
    return this.#ids("/v2/commerce/listings", options);
  }

  /** Full buy/sell listings by item ID (`/v2/commerce/listings?ids=...`). */
  listings(
    ids: readonly number[],
    options: Gw2RequestOptions = {},
  ): Promise<BulkResult<Gw2Listing>> {
    return this.#bulk("/v2/commerce/listings", listingSchema, ids, options);
  }

  listingsPage(options: PageOptions = {}): Promise<PageResult<Gw2Listing>> {
    return this.#page("/v2/commerce/listings", listingSchema, options);
  }

  /**
   * Quote for exchanging `quantity` coins (copper) into gems
   * (`/v2/commerce/exchange/coins`). Result `quantity` is gems received.
   */
  coinsToGems(
    quantity: number,
    options: Gw2RequestOptions = {},
  ): Promise<Gw2Exchange> {
    return this.#exchange("coins", quantity, options);
  }

  /**
   * Quote for exchanging `quantity` gems into coins
   * (`/v2/commerce/exchange/gems`). Result `quantity` is copper received.
   */
  gemsToCoins(
    quantity: number,
    options: Gw2RequestOptions = {},
  ): Promise<Gw2Exchange> {
    return this.#exchange("gems", quantity, options);
  }

  /** All currency IDs (`/v2/currencies`). */
  currencyIds(options: Gw2RequestOptions = {}): Promise<number[]> {
    return this.#ids("/v2/currencies", options);
  }

  /** Currencies by ID (`/v2/currencies?ids=...`). */
  currencies(
    ids: readonly number[],
    options: Gw2RequestOptions = {},
  ): Promise<BulkResult<Gw2Currency>> {
    return this.#bulk("/v2/currencies", currencySchema, ids, options);
  }

  currenciesPage(options: PageOptions = {}): Promise<PageResult<Gw2Currency>> {
    return this.#page("/v2/currencies", currencySchema, options);
  }

  async #ids(path: string, options: Gw2RequestOptions): Promise<number[]> {
    const { data } = await this.#http.request(path, idListSchema, options);
    return data;
  }

  async #exchange(
    kind: "coins" | "gems",
    quantity: number,
    options: Gw2RequestOptions,
  ): Promise<Gw2Exchange> {
    assertPositiveInteger(quantity, "quantity");
    const { data } = await this.#http.request(
      `/v2/commerce/exchange/${kind}`,
      exchangeSchema,
      { ...options, query: { quantity } },
    );
    return data as Gw2Exchange;
  }

  async #bulk<T extends { id: number }>(
    path: string,
    schema: z.ZodType<unknown>,
    ids: readonly number[],
    options: Gw2RequestOptions,
  ): Promise<BulkResult<T>> {
    for (const id of ids) {
      assertPositiveInteger(id, "id");
    }
    const uniqueIds = [...new Set(ids)];
    const items: T[] = [];
    const returnedIds = new Set<number>();

    // Sequential chunks: the rate limiter is the bottleneck anyway, and
    // sequential requests keep ordering (and failure attribution) simple.
    for (
      let start = 0;
      start < uniqueIds.length;
      start += MAX_IDS_PER_REQUEST
    ) {
      const chunk = uniqueIds.slice(start, start + MAX_IDS_PER_REQUEST);
      let chunkItems: T[];
      try {
        const { data } = await this.#http.request(path, schema.array(), {
          ...options,
          query: { ids: chunk.join(",") },
        });
        chunkItems = data as T[];
      } catch (error) {
        // A chunk whose IDs are all unknown gets 404 rather than 206;
        // for a bulk lookup that means "all missing", not a failure.
        if (error instanceof Gw2HttpError && error.status === 404) {
          continue;
        }
        throw error;
      }
      for (const item of chunkItems) {
        items.push(item);
        returnedIds.add(item.id);
      }
    }

    return {
      items,
      missingIds: uniqueIds.filter((id) => !returnedIds.has(id)),
    };
  }

  async #page<T>(
    path: string,
    schema: z.ZodType<unknown>,
    options: PageOptions,
  ): Promise<PageResult<T>> {
    const page = options.page ?? 0;
    const pageSize = options.pageSize ?? MAX_IDS_PER_REQUEST;
    if (!Number.isInteger(page) || page < 0) {
      throw new RangeError(`page must be a non-negative integer, got ${page}`);
    }
    if (
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > MAX_IDS_PER_REQUEST
    ) {
      throw new RangeError(
        `pageSize must be an integer between 1 and ${MAX_IDS_PER_REQUEST}, got ${pageSize}`,
      );
    }
    const { data, headers } = await this.#http.request(path, schema.array(), {
      ...options,
      query: { page, page_size: pageSize },
    });
    // Headers.get is case-insensitive per the Fetch spec, so the API's
    // X-Page-Total casing (or any proxy's recasing) needs no handling.
    return {
      items: data as T[],
      page,
      pageSize,
      pageTotal: headerInt(headers, "x-page-total"),
      resultTotal: headerInt(headers, "x-result-total"),
      resultCount: headerInt(headers, "x-result-count"),
    };
  }
}

function headerInt(headers: Headers, name: string): number | undefined {
  const value = headers.get(name);
  if (value === null) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : undefined;
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
}
