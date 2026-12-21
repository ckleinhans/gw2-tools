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
  accountRecipesSchema,
  accountSchema,
  bankSchema,
  charactersSchema,
  dailyCraftingSchema,
  materialsSchema,
  sharedInventorySchema,
  walletSchema,
  buildSchema,
  currencySchema,
  exchangeSchema,
  idListSchema,
  itemSchema,
  listingSchema,
  priceSchema,
  recipeSchema,
  subtokenSchema,
  tokenInfoSchema,
  wizardsVaultListingSchema,
  wizardsVaultObjectiveSchema,
  wizardsVaultSchema,
  type Gw2Account,
  type Gw2Bank,
  type Gw2Character,
  type Gw2MaterialStack,
  type Gw2SharedInventory,
  type Gw2WalletEntry,
  type Gw2Build,
  type Gw2Currency,
  type Gw2Exchange,
  type Gw2Item,
  type Gw2Listing,
  type Gw2Permission,
  type Gw2Price,
  type Gw2Recipe,
  type Gw2Subtoken,
  type Gw2TokenInfo,
  type Gw2WizardsVault,
  type Gw2WizardsVaultListing,
  type Gw2WizardsVaultObjective,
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

export interface CreateSubtokenOptions {
  /** Permission scopes the subtoken may use; must be non-empty. */
  permissions: readonly Gw2Permission[];
  /** Expiry instant; sent to the API as an ISO-8601 timestamp. */
  expire: Date | string;
  /** Optional URL prefixes the subtoken is restricted to. */
  urls?: readonly string[];
}

/** Per-call options for authenticated methods (the key is positional). */
export type AuthenticatedOptions = Omit<Gw2RequestOptions, "apiKey">;

/**
 * Bulk chunk requests in flight at once, by default. Ingestion is
 * latency-bound when chunks are fetched one at a time (a full item
 * sweep is ~375 requests at 200 IDs each), so chunks overlap; the
 * token bucket in Gw2HttpClient still gates every request attempt,
 * so the sustained rate stays within the 300/minute budget.
 */
export const DEFAULT_BULK_CONCURRENCY = 8;

export interface Gw2ApiClientOptions extends Gw2HttpClientOptions {
  /**
   * Max bulk chunk requests in flight at once. Default
   * {@link DEFAULT_BULK_CONCURRENCY}. `1` restores fully sequential
   * chunk fetching. The rate limiter applies regardless.
   */
  bulkConcurrency?: number;
}

export interface PageOptions extends Gw2RequestOptions {
  /** Zero-based page index. Default 0. */
  page?: number;
  /** Page size, 1-200. Default 200. */
  pageSize?: number;
}

export class Gw2ApiClient {
  readonly #http: Gw2HttpClient;
  readonly #bulkConcurrency: number;

  constructor(options: Gw2ApiClientOptions = {}) {
    const bulkConcurrency = options.bulkConcurrency ?? DEFAULT_BULK_CONCURRENCY;
    if (!Number.isInteger(bulkConcurrency) || bulkConcurrency < 1) {
      throw new RangeError(
        `bulkConcurrency must be a positive integer, got ${bulkConcurrency}`,
      );
    }
    this.#bulkConcurrency = bulkConcurrency;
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

  /**
   * Current Wizard's Vault season (`/v2/wizardsvault`, public): title,
   * start/end, and the listing/objective ids currently on offer. The
   * bare listings/objectives endpoints also resolve ids from past
   * seasons, so season membership comes from here.
   */
  async wizardsVault(
    options: Gw2RequestOptions = {},
  ): Promise<Gw2WizardsVault> {
    const { data } = await this.#http.request(
      "/v2/wizardsvault",
      wizardsVaultSchema,
      options,
    );
    return data as Gw2WizardsVault;
  }

  /** All Wizard's Vault listing IDs (`/v2/wizardsvault/listings`). */
  wizardsVaultListingIds(options: Gw2RequestOptions = {}): Promise<number[]> {
    return this.#ids("/v2/wizardsvault/listings", options);
  }

  /**
   * Astral Reward listings by ID (`/v2/wizardsvault/listings?ids=...`):
   * item, quantity, shelf (`Featured`/`Normal`/`Legacy`), and Astral
   * Acclaim cost. No purchase limit is exposed by the public API.
   */
  wizardsVaultListings(
    ids: readonly number[],
    options: Gw2RequestOptions = {},
  ): Promise<BulkResult<Gw2WizardsVaultListing>> {
    return this.#bulk(
      "/v2/wizardsvault/listings",
      wizardsVaultListingSchema,
      ids,
      options,
    );
  }

  wizardsVaultListingsPage(
    options: PageOptions = {},
  ): Promise<PageResult<Gw2WizardsVaultListing>> {
    return this.#page(
      "/v2/wizardsvault/listings",
      wizardsVaultListingSchema,
      options,
    );
  }

  /** All Wizard's Vault objective IDs (`/v2/wizardsvault/objectives`). */
  wizardsVaultObjectiveIds(options: Gw2RequestOptions = {}): Promise<number[]> {
    return this.#ids("/v2/wizardsvault/objectives", options);
  }

  /**
   * Wizard's Vault objectives by ID
   * (`/v2/wizardsvault/objectives?ids=...`): title, track
   * (`PvE`/`PvP`/`WvW`), and Astral Acclaim rewarded.
   */
  wizardsVaultObjectives(
    ids: readonly number[],
    options: Gw2RequestOptions = {},
  ): Promise<BulkResult<Gw2WizardsVaultObjective>> {
    return this.#bulk(
      "/v2/wizardsvault/objectives",
      wizardsVaultObjectiveSchema,
      ids,
      options,
    );
  }

  wizardsVaultObjectivesPage(
    options: PageOptions = {},
  ): Promise<PageResult<Gw2WizardsVaultObjective>> {
    return this.#page(
      "/v2/wizardsvault/objectives",
      wizardsVaultObjectiveSchema,
      options,
    );
  }

  /**
   * Info about an API key or subtoken (`/v2/tokeninfo`): name, granted
   * permissions, and for subtokens the expiry. The key is used for this
   * call only and is never stored on the client.
   */
  async tokenInfo(
    apiKey: string,
    options: AuthenticatedOptions = {},
  ): Promise<Gw2TokenInfo> {
    assertApiKey(apiKey);
    const { data } = await this.#http.request(
      "/v2/tokeninfo",
      tokenInfoSchema,
      {
        ...options,
        apiKey,
      },
    );
    return data as Gw2TokenInfo;
  }

  /**
   * Mint a scoped, expiring subtoken from a full API key
   * (`/v2/createsubtoken`), e.g. to hand a browser-side feature a
   * read-only, short-lived credential. The returned subtoken is a secret.
   */
  async createSubtoken(
    apiKey: string,
    subtoken: CreateSubtokenOptions,
    options: AuthenticatedOptions = {},
  ): Promise<Gw2Subtoken> {
    assertApiKey(apiKey);
    if (subtoken.permissions.length === 0) {
      throw new RangeError("permissions must be non-empty");
    }
    const expire =
      subtoken.expire instanceof Date
        ? subtoken.expire
        : new Date(subtoken.expire);
    if (Number.isNaN(expire.getTime())) {
      throw new RangeError(`expire is not a valid date: ${subtoken.expire}`);
    }
    const { data } = await this.#http.request(
      "/v2/createsubtoken",
      subtokenSchema,
      {
        ...options,
        apiKey,
        query: {
          permissions: subtoken.permissions.join(","),
          expire: expire.toISOString(),
          ...(subtoken.urls && subtoken.urls.length > 0
            ? { urls: subtoken.urls.join(",") }
            : {}),
        },
      },
    );
    return data as Gw2Subtoken;
  }

  /** Basic account info (`/v2/account`). Requires the `account` scope. */
  async account(
    apiKey: string,
    options: AuthenticatedOptions = {},
  ): Promise<Gw2Account> {
    assertApiKey(apiKey);
    const { data } = await this.#http.request("/v2/account", accountSchema, {
      ...options,
      apiKey,
    });
    return data as Gw2Account;
  }

  /** Wallet balances (`/v2/account/wallet`). Requires `wallet`. */
  async accountWallet(
    apiKey: string,
    options: AuthenticatedOptions = {},
  ): Promise<Gw2WalletEntry[]> {
    return this.#authed("/v2/account/wallet", walletSchema, apiKey, options);
  }

  /**
   * Material storage (`/v2/account/materials`), zero counts included.
   * Requires `inventories`.
   */
  async accountMaterials(
    apiKey: string,
    options: AuthenticatedOptions = {},
  ): Promise<Gw2MaterialStack[]> {
    return this.#authed(
      "/v2/account/materials",
      materialsSchema,
      apiKey,
      options,
    );
  }

  /** Bank contents (`/v2/account/bank`); null = empty slot. `inventories`. */
  async accountBank(
    apiKey: string,
    options: AuthenticatedOptions = {},
  ): Promise<Gw2Bank> {
    return this.#authed("/v2/account/bank", bankSchema, apiKey, options);
  }

  /**
   * Shared inventory slots (`/v2/account/inventory`); null = empty.
   * Requires `inventories`.
   */
  async accountInventory(
    apiKey: string,
    options: AuthenticatedOptions = {},
  ): Promise<Gw2SharedInventory> {
    return this.#authed(
      "/v2/account/inventory",
      sharedInventorySchema,
      apiKey,
      options,
    );
  }

  /** Unlocked recipe ids (`/v2/account/recipes`). Requires `unlocks`. */
  async accountRecipes(
    apiKey: string,
    options: AuthenticatedOptions = {},
  ): Promise<number[]> {
    return this.#authed(
      "/v2/account/recipes",
      accountRecipesSchema,
      apiKey,
      options,
    );
  }

  /**
   * Daily-crafting ids already crafted today
   * (`/v2/account/dailycrafting`). Requires `progression`.
   */
  async accountDailyCrafting(
    apiKey: string,
    options: AuthenticatedOptions = {},
  ): Promise<string[]> {
    return this.#authed(
      "/v2/account/dailycrafting",
      dailyCraftingSchema,
      apiKey,
      options,
    );
  }

  /** All daily-crafting ids (`/v2/dailycrafting`, public). */
  async dailyCraftingIds(options: Gw2RequestOptions = {}): Promise<string[]> {
    const { data } = await this.#http.request(
      "/v2/dailycrafting",
      dailyCraftingSchema,
      options,
    );
    return data;
  }

  /**
   * All characters with discipline ratings and (with `inventories`)
   * bag contents, in one call (`/v2/characters?ids=all`).
   * Requires `characters`. Character data can be minutes stale.
   */
  async charactersAll(
    apiKey: string,
    options: AuthenticatedOptions = {},
  ): Promise<Gw2Character[]> {
    assertApiKey(apiKey);
    const { data } = await this.#http.request(
      "/v2/characters",
      charactersSchema,
      { ...options, apiKey, query: { ids: "all" } },
    );
    return data as Gw2Character[];
  }

  async #authed<T>(
    path: string,
    schema: z.ZodType<T>,
    apiKey: string,
    options: AuthenticatedOptions,
  ): Promise<T> {
    assertApiKey(apiKey);
    const { data } = await this.#http.request(path, schema, {
      ...options,
      apiKey,
    });
    return data;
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
    const chunks: number[][] = [];
    for (
      let start = 0;
      start < uniqueIds.length;
      start += MAX_IDS_PER_REQUEST
    ) {
      chunks.push(uniqueIds.slice(start, start + MAX_IDS_PER_REQUEST));
    }

    // Bounded-concurrency chunk fetching: per-request latency, not the
    // rate limiter, dominated sequential sweeps (~1s/request x ~375
    // requests for a full item sync). Every attempt still acquires a
    // token first, so the sustained rate is unchanged. Results are
    // reassembled in chunk order, so callers see the same ordering as
    // sequential fetching. On the first hard failure no new chunks
    // start; in-flight chunks settle, then that error is thrown.
    const chunkResults: T[][] = chunks.map(() => []);
    let nextChunk = 0;
    let failure: unknown;
    const worker = async (): Promise<void> => {
      while (failure === undefined && nextChunk < chunks.length) {
        const index = nextChunk;
        nextChunk += 1;
        const chunk = chunks[index] as number[];
        try {
          const { data } = await this.#http.request(path, schema.array(), {
            ...options,
            query: { ids: chunk.join(",") },
          });
          chunkResults[index] = data as T[];
        } catch (error) {
          // A chunk whose IDs are all unknown gets 404 rather than 206;
          // for a bulk lookup that means "all missing", not a failure.
          if (error instanceof Gw2HttpError && error.status === 404) {
            continue;
          }
          failure ??= error;
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(this.#bulkConcurrency, chunks.length) },
        () => worker(),
      ),
    );
    if (failure !== undefined) {
      throw failure;
    }

    const items = chunkResults.flat();
    const returnedIds = new Set(items.map((item) => item.id));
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

function assertApiKey(apiKey: string): void {
  if (typeof apiKey !== "string" || apiKey.trim() === "") {
    throw new RangeError("apiKey must be a non-empty string");
  }
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
}
