import { createHash } from "node:crypto";

import {
  Gw2ApiClient,
  Gw2HttpError,
  Gw2RateLimitError,
  redactSecrets,
  type Gw2Character,
  type Gw2ItemStack,
} from "@gw2-tools/gw2-api";

import {
  ACCOUNT_SCOPES,
  type AccountOverview,
  type AccountScope,
  type DailyCraftingDto,
  type DisciplineDto,
  type InventorySummaryDto,
  type WalletEntryDto,
} from "@/lib/account-types";
import { ApiError } from "@/server/api";
import {
  missingScopes,
  SESSION_TTL_MS,
  type AccountSession,
} from "@/server/account-session";
import { logEvent } from "@/server/log";

/**
 * GW2 account features, server side (Component 9).
 *
 * Security invariants (tested in account.test.ts):
 * - The user's API key exists only for the duration of
 *   createAccountSession: POST body -> tokeninfo -> createsubtoken
 *   -> discarded. It is never stored, logged, cookied, put in a URL,
 *   or echoed in any response/error (upstream error text is
 *   redacted by the gw2-api client, and mapped to generic messages
 *   here regardless).
 * - Everything after that uses the scoped, expiring, URL-restricted
 *   subtoken from the signed httpOnly cookie (account-session.ts).
 * - Account data is cached in-process for 5 minutes keyed by the
 *   SHA-256 hash of the subtoken — never the raw subtoken — with a
 *   bounded size. "Forget" evicts the entry. Nothing account-shaped
 *   touches the database.
 * - Least privilege: the subtoken gets only granted ∩ ACCOUNT_SCOPES
 *   (a key with tradingpost/guilds/etc. does not pass those through),
 *   and each section degrades independently when its scope is absent.
 */

/** Endpoints the session subtoken is restricted to (URL allowlist). */
export const SUBTOKEN_URLS = [
  "/v2/tokeninfo",
  "/v2/account",
  "/v2/account/wallet",
  "/v2/account/materials",
  "/v2/account/bank",
  "/v2/account/inventory",
  "/v2/account/recipes",
  "/v2/account/dailycrafting",
  "/v2/characters",
] as const;

/**
 * Numeric GW2 currency id -> internal solver slug, for the currencies
 * the DB seeds (packages/db seed). Wallet entries outside this map
 * display by API name and simply do not credit the solver.
 */
export const CURRENCY_SLUGS: ReadonlyMap<number, string> = new Map([
  [1, "coin"],
  [2, "karma"],
  [3, "laurel"],
  [4, "gem"],
  [7, "fractal-relic"],
  [23, "spirit-shard"],
  [26, "wvw-skirmish-ticket"],
  [29, "provisioner-token"],
]);

export interface AccountContext {
  overview: AccountOverview;
  /** Owned item counts: materials + bank + shared + character bags. */
  ownedItems: Map<number, number>;
  /** Owned solver-valued currencies by slug. */
  ownedCurrencies: Map<string, number>;
  /** Undefined when the unlocks scope is missing (do not gate). */
  unlockedRecipeIds: Set<number> | undefined;
  /** Undefined when the characters scope is missing (do not gate). */
  disciplines: Map<string, number> | undefined;
}

export interface AccountDeps {
  client: Gw2ApiClient;
  now: () => number;
}

const globalStore = globalThis as typeof globalThis & {
  __gw2AccountClient?: Gw2ApiClient;
  __gw2AccountCache?: Map<
    string,
    { expiresAt: number; context: AccountContext }
  >;
  __gw2CurrencyInfo?: Map<number, { name: string; icon: string | null }>;
};

export function defaultAccountDeps(): AccountDeps {
  // One client process-wide so its 300/min token bucket is shared
  // across all account traffic from this web tier.
  globalStore.__gw2AccountClient ??= new Gw2ApiClient();
  return { client: globalStore.__gw2AccountClient, now: Date.now };
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

function cache(): Map<string, { expiresAt: number; context: AccountContext }> {
  globalStore.__gw2AccountCache ??= new Map();
  return globalStore.__gw2AccountCache;
}

function cacheKey(subtoken: string): string {
  return createHash("sha256").update(subtoken).digest("hex");
}

export function evictAccountCache(subtoken: string): void {
  cache().delete(cacheKey(subtoken));
}

/** Test hook: drop all cached account data. */
export function resetAccountCache(): void {
  cache().clear();
}

function upstreamError(error: unknown, secrets: readonly string[]): ApiError {
  if (error instanceof Gw2RateLimitError) {
    return new ApiError(
      429,
      "upstream_rate_limited",
      "The Guild Wars 2 API is rate limiting requests; try again shortly.",
    );
  }
  if (
    error instanceof Gw2HttpError &&
    (error.status === 401 || error.status === 403)
  ) {
    return new ApiError(
      401,
      "invalid_key",
      "That API key was rejected by the Guild Wars 2 API. Check that it " +
        "was copied in full and has not been deleted.",
    );
  }
  // Log a redacted one-liner only; never the raw error object, whose
  // fields could one day carry request detail.
  const message = error instanceof Error ? error.message : "unknown error";
  logEvent("error", "gw2 account upstream failure", {
    errorMessage: redactSecrets(message, secrets),
  });
  return new ApiError(
    502,
    "upstream_unavailable",
    "The Guild Wars 2 API could not be reached; try again shortly.",
  );
}

/**
 * Validate a pasted API key and mint the session subtoken.
 * The key is used for these two calls and then goes out of scope.
 */
export async function createAccountSession(
  apiKey: string,
  deps: AccountDeps,
): Promise<{ session: AccountSession; context: AccountContext }> {
  let info;
  try {
    info = await deps.client.tokenInfo(apiKey);
  } catch (error) {
    throw upstreamError(error, [apiKey]);
  }
  if (info.type === "Subtoken") {
    throw new ApiError(
      400,
      "subtoken_not_key",
      "That looks like a subtoken, not a full API key. Paste a key from " +
        "account.arena.net/applications.",
    );
  }
  const granted = ACCOUNT_SCOPES.filter((scope) =>
    info.permissions.includes(scope),
  );
  if (!granted.includes("account")) {
    throw new ApiError(
      403,
      "missing_scope",
      "That API key does not grant the required 'account' permission. " +
        "Create a key with at least account, inventories, characters, " +
        "wallet, and unlocks.",
    );
  }

  const expiresAt = deps.now() + SESSION_TTL_MS;
  let subtoken: string;
  try {
    ({ subtoken } = await deps.client.createSubtoken(apiKey, {
      permissions: granted,
      expire: new Date(expiresAt),
      urls: SUBTOKEN_URLS,
    }));
  } catch (error) {
    throw upstreamError(error, [apiKey]);
  }
  // apiKey goes out of scope here; only the subtoken lives on.

  const provisional: AccountSession = {
    subtoken,
    scopes: granted,
    accountName: "",
    expiresAt,
  };
  // Fetching the overview now validates the subtoken end to end
  // (scopes + URL allowlist) before any cookie is set, and warms
  // the cache so /account renders immediately.
  let context: AccountContext;
  try {
    context = await fetchAccountContext(provisional, deps);
  } catch (error) {
    // A just-minted subtoken being rejected is an upstream/our-side
    // failure, not an expired session; say so instead of looping
    // the user through reconnect.
    if (error instanceof ApiError && error.code === "session_expired") {
      throw new ApiError(
        502,
        "upstream_unavailable",
        "The Guild Wars 2 API rejected the new session; try again shortly.",
      );
    }
    throw error;
  }
  const session: AccountSession = {
    ...provisional,
    accountName: context.overview.accountName,
  };
  storeInCache(session, context, deps.now());
  return { session, context };
}

function storeInCache(
  session: AccountSession,
  context: AccountContext,
  now: number,
): void {
  const entries = cache();
  const key = cacheKey(session.subtoken);
  entries.delete(key);
  entries.set(key, { expiresAt: now + CACHE_TTL_MS, context });
  while (entries.size > CACHE_MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

/**
 * Overview + solver context for a session, from the hashed cache
 * when fresh. Throws ApiError(401, "session_expired") when the
 * subtoken is no longer accepted upstream.
 */
export async function getAccountContext(
  session: AccountSession,
  deps: AccountDeps,
  options: { refresh?: boolean } = {},
): Promise<AccountContext> {
  const now = deps.now();
  if (!options.refresh) {
    const hit = cache().get(cacheKey(session.subtoken));
    if (hit && hit.expiresAt > now) return hit.context;
  }
  const context = await fetchAccountContext(session, deps);
  storeInCache(session, context, now);
  return context;
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

async function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await promise };
  } catch (error) {
    return { ok: false, error };
  }
}

function isAuthFailure(error: unknown): boolean {
  return (
    error instanceof Gw2HttpError &&
    (error.status === 401 || error.status === 403)
  );
}

async function fetchAccountContext(
  session: AccountSession,
  deps: AccountDeps,
): Promise<AccountContext> {
  const { client } = deps;
  const token = session.subtoken;
  const has = (scope: AccountScope) => session.scopes.includes(scope);
  const warnings: string[] = [];

  const accountResult = await settle(client.account(token));
  if (!accountResult.ok) {
    if (isAuthFailure(accountResult.error)) {
      evictAccountCache(token);
      throw new ApiError(
        401,
        "session_expired",
        "Your account session has expired. Connect your API key again.",
      );
    }
    throw upstreamError(accountResult.error, [token]);
  }
  const account = accountResult.value;

  const [walletR, materialsR, bankR, sharedR, charactersR, recipesR, dailyR] =
    await Promise.all([
      has("wallet") ? settle(client.accountWallet(token)) : null,
      has("inventories") ? settle(client.accountMaterials(token)) : null,
      has("inventories") ? settle(client.accountBank(token)) : null,
      has("inventories") ? settle(client.accountInventory(token)) : null,
      has("characters") ? settle(client.charactersAll(token)) : null,
      has("unlocks") ? settle(client.accountRecipes(token)) : null,
      has("progression")
        ? settle(
            Promise.all([
              client.accountDailyCrafting(token),
              client.dailyCraftingIds(),
            ]),
          )
        : null,
    ]);

  const section = <T>(result: Settled<T> | null, label: string): T | null => {
    if (result === null) return null;
    if (!result.ok) {
      warnings.push(`${label} could not be loaded from the GW2 API.`);
      return null;
    }
    return result.value;
  };

  const walletRaw = section(walletR, "Wallet");
  const materials = section(materialsR, "Material storage");
  const bank = section(bankR, "Bank");
  const shared = section(sharedR, "Shared inventory");
  const characters = section(charactersR, "Characters");
  const unlocked = section(recipesR, "Unlocked recipes");
  const daily = section(dailyR, "Daily crafting");

  // --- Owned items -------------------------------------------------------
  const ownedItems = new Map<number, number>();
  const addStacks = (
    stacks: readonly (Gw2ItemStack | null)[] | null,
  ): { distinctItems: number; totalItems: number } | null => {
    if (stacks === null) return null;
    const distinct = new Set<number>();
    let total = 0;
    for (const stack of stacks) {
      if (!stack || stack.count <= 0) continue;
      ownedItems.set(stack.id, (ownedItems.get(stack.id) ?? 0) + stack.count);
      distinct.add(stack.id);
      total += stack.count;
    }
    return { distinctItems: distinct.size, totalItems: total };
  };

  const materialsSummary = addStacks(materials);
  const bankSummary = addStacks(bank);
  const sharedSummary = addStacks(shared);
  const characterStacks: Gw2ItemStack[] = [];
  if (characters) {
    for (const character of characters) {
      for (const bag of character.bags ?? []) {
        if (!bag) continue;
        for (const stack of bag.inventory) {
          if (stack) characterStacks.push(stack);
        }
      }
    }
  }
  // Bag contents need the inventories scope; without it the API
  // omits them, which must read as "unknown", not zero.
  const charactersSummary =
    characters && has("inventories") ? addStacks(characterStacks) : null;

  const inventory: InventorySummaryDto = {
    distinctItems: ownedItems.size,
    totalItems: [...ownedItems.values()].reduce((sum, n) => sum + n, 0),
    materials: materialsSummary,
    bank: bankSummary,
    shared: sharedSummary,
    characters: charactersSummary,
  };

  // --- Wallet ------------------------------------------------------------
  let wallet: WalletEntryDto[] | null = null;
  const ownedCurrencies = new Map<string, number>();
  if (walletRaw !== null) {
    const info = await currencyInfo(
      client,
      walletRaw.map((entry) => entry.id),
    );
    wallet = walletRaw
      .map((entry) => ({
        currencyId: entry.id,
        name: info.get(entry.id)?.name ?? `Currency ${entry.id}`,
        icon: info.get(entry.id)?.icon ?? null,
        slug: CURRENCY_SLUGS.get(entry.id) ?? null,
        value: entry.value,
      }))
      .sort((a, b) => a.currencyId - b.currencyId);
    for (const entry of wallet) {
      if (entry.slug && entry.value > 0) {
        ownedCurrencies.set(entry.slug, entry.value);
      }
    }
  }

  // --- Disciplines ---------------------------------------------------------
  let disciplines: DisciplineDto[] | null = null;
  let disciplineRatings: Map<string, number> | undefined;
  if (characters !== null) {
    const byDiscipline = new Map<string, DisciplineDto["characters"]>();
    for (const character of characters) {
      for (const entry of character.crafting ?? []) {
        const list = byDiscipline.get(entry.discipline) ?? [];
        list.push({
          name: character.name,
          rating: entry.rating,
          active: entry.active,
        });
        byDiscipline.set(entry.discipline, list);
      }
    }
    disciplines = [...byDiscipline.entries()]
      .map(([discipline, chars]) => {
        const sorted = chars.sort((a, b) => b.rating - a.rating);
        return {
          discipline,
          rating: sorted[0]?.rating ?? 0,
          characters: sorted,
        };
      })
      .sort((a, b) => a.discipline.localeCompare(b.discipline));
    disciplineRatings = new Map(
      disciplines.map((entry) => [entry.discipline, entry.rating]),
    );
  }

  // --- Daily crafting ------------------------------------------------------
  let dailyCrafting: DailyCraftingDto | null = null;
  if (daily !== null) {
    const [doneIds, allIds] = daily;
    const done = new Set(doneIds);
    const entries = allIds.map((id) => ({
      id,
      label: id
        .split("_")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" "),
      done: done.has(id),
    }));
    dailyCrafting = {
      entries,
      doneCount: entries.filter((entry) => entry.done).length,
      total: entries.length,
    };
  }

  const overview: AccountOverview = {
    accountName: account.name,
    scopes: session.scopes,
    missingScopes: missingScopes(session.scopes),
    fetchedAt: new Date(deps.now()).toISOString(),
    wallet,
    inventory,
    disciplines,
    characterNames: characters
      ? characters.map((character: Gw2Character) => character.name)
      : null,
    unlockedRecipeCount: unlocked ? unlocked.length : null,
    dailyCrafting,
    warnings,
  };

  return {
    overview,
    ownedItems,
    ownedCurrencies,
    unlockedRecipeIds: unlocked ? new Set(unlocked) : undefined,
    disciplines: disciplineRatings,
  };
}

/** Currency display names/icons, cached process-wide (public data). */
async function currencyInfo(
  client: Gw2ApiClient,
  ids: readonly number[],
): Promise<Map<number, { name: string; icon: string | null }>> {
  globalStore.__gw2CurrencyInfo ??= new Map();
  const info = globalStore.__gw2CurrencyInfo;
  const missing = [...new Set(ids)].filter((id) => !info.has(id));
  if (missing.length > 0) {
    try {
      const { items } = await client.currencies(missing);
      for (const currency of items) {
        info.set(currency.id, {
          name: currency.name,
          icon: currency.icon ?? null,
        });
      }
    } catch {
      // Names/icons are cosmetic; fall back to "Currency <id>".
    }
  }
  return info;
}

// --- Turnstile (env-gated bot check on session creation) -------------------

export interface TurnstileDeps {
  secret: string | undefined;
  fetchImpl: typeof fetch;
}

/**
 * Verify a Cloudflare Turnstile token when TURNSTILE_SECRET_KEY is
 * configured; a no-op otherwise. The hook point exists so enabling
 * it is configuration, not code. Fails closed when
 * configured but the token is missing/invalid/unverifiable.
 */
export async function verifyTurnstile(
  token: string | undefined,
  remoteIp: string | undefined,
  deps: TurnstileDeps = {
    secret: process.env.TURNSTILE_SECRET_KEY,
    fetchImpl: fetch,
  },
): Promise<void> {
  if (!deps.secret) return;
  if (!token) {
    throw new ApiError(403, "captcha_required", "Bot check required.");
  }
  let success = false;
  try {
    const body = new URLSearchParams({ secret: deps.secret, response: token });
    if (remoteIp) body.set("remoteip", remoteIp);
    const response = await deps.fetchImpl(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body,
        signal: AbortSignal.timeout(5_000),
      },
    );
    const result = (await response.json()) as { success?: unknown };
    success = result.success === true;
  } catch {
    success = false;
  }
  if (!success) {
    throw new ApiError(403, "captcha_failed", "Bot check failed; try again.");
  }
}
