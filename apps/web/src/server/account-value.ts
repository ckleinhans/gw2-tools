import { rationalFromInt } from "@gw2-tools/core";
import {
  Gw2HttpError,
  Gw2RateLimitError,
  redactSecrets,
  type Gw2ItemStack,
} from "@gw2-tools/gw2-api";
import { items, pricesCurrent, type Db } from "@gw2-tools/db";
import { inArray } from "drizzle-orm";

import type { AccountScope } from "@/lib/account-types";
import {
  ACCOUNT_VALUE_SOURCE_LABELS,
  valueAccount,
  type AccountValuation,
  type AccountValueSource,
  type ItemPriceInfo,
  type SourceValuation,
  type ValueStack,
} from "@/lib/account-value";
import {
  CURRENCY_SLUGS,
  defaultAccountDeps,
  type AccountDeps,
} from "@/server/account";
import type { AccountSession } from "@/server/account-session";
import { getDb } from "@/server/db";
import { logEvent } from "@/server/log";
import { getComputeMetadata } from "@/server/tool-values";

/**
 * Account value page, server side.
 *
 * Account data comes from the official GW2 API only; no third-party
 * API is involved. Prices and currency conversion rates are the
 * site's own ingested/computed data, as everywhere else.
 *
 * Reuses the account session exactly as account.ts does: the scoped,
 * expiring subtoken from the signed httpOnly cookie, against the
 * endpoints already on its URL allowlist (wallet, materials, bank,
 * shared inventory, characters — no new endpoints, no new scopes).
 * The subtoken is never logged or returned; upstream error text is
 * redacted before logging and never shown.
 *
 * Nothing is persisted: account data is fetched per page view,
 * valued in memory against prices_current and the compute run's
 * currency rates, and discarded. Unlike the account overview there
 * is deliberately no in-process cache here, so "forget key" has no
 * second copy to evict and a refresh always shows current holdings.
 * The shared GW2 client token bucket bounds upstream traffic.
 *
 * Each section degrades on its own: a missing scope or a failed
 * upstream call marks that section unavailable with a plain-language
 * reason while the rest still value. Only when every attempted
 * section is rejected as unauthenticated is the session reported
 * expired, so the page can ask for a reconnect instead of showing
 * a page of zeros.
 */

export interface AccountValueSection {
  source: AccountValueSource;
  label: string;
  status: "ok" | "missing-scope" | "unavailable";
  /** Why the section is missing, when it is. Human copy, no upstream text. */
  message: string | null;
  valuation: SourceValuation | null;
}

export interface AccountValueWalletSection {
  status: "ok" | "missing-scope" | "unavailable";
  message: string | null;
}

export type AccountValueResult =
  | { status: "session-expired" }
  | { status: "unavailable" }
  | {
      status: "ok";
      accountName: string;
      /** ISO time the account data was fetched from the GW2 API. */
      fetchedAt: string;
      /** Newest prices_current row used, ISO; null when nothing was priced. */
      pricesAsOf: string | null;
      /** False when the price database could not be read at all. */
      pricesAvailable: boolean;
      sections: AccountValueSection[];
      walletSection: AccountValueWalletSection;
      valuation: AccountValuation;
    };

export interface AccountValueDeps extends AccountDeps {
  db: Db | null;
}

export function defaultAccountValueDeps(): AccountValueDeps {
  return { ...defaultAccountDeps(), db: getDb() };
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

function failureMessage(label: string, error: unknown): string {
  if (error instanceof Gw2RateLimitError) {
    return `${label} could not be loaded because the Guild Wars 2 API is rate limiting requests. Try again shortly.`;
  }
  return `${label} could not be loaded from the Guild Wars 2 API just now.`;
}

function toStacks(stacks: readonly (Gw2ItemStack | null)[]): ValueStack[] {
  const out: ValueStack[] = [];
  for (const stack of stacks) {
    if (!stack || stack.count <= 0) continue;
    out.push({
      id: stack.id,
      count: stack.count,
      binding: typeof stack.binding === "string" ? stack.binding : undefined,
    });
  }
  return out;
}

const ITEM_QUERY_CHUNK = 500;

/**
 * Catalog + current prices for the held item ids, plus the newest
 * price timestamp among them. A database failure degrades to "no
 * prices" (everything unpriced, coin still exact) rather than
 * failing the page.
 */
async function loadItemPrices(
  db: Db | null,
  ids: readonly number[],
): Promise<{
  items: Map<number, ItemPriceInfo>;
  pricesAsOf: string | null;
  pricesAvailable: boolean;
}> {
  const empty = {
    items: new Map<number, ItemPriceInfo>(),
    pricesAsOf: null,
    pricesAvailable: false,
  };
  if (!db) return empty;
  try {
    const unique = [...new Set(ids)];
    const itemRows = [];
    const priceRows = [];
    for (let i = 0; i < unique.length; i += ITEM_QUERY_CHUNK) {
      const chunk = unique.slice(i, i + ITEM_QUERY_CHUNK);
      const [chunkItems, chunkPrices] = await Promise.all([
        db
          .select({
            id: items.id,
            name: items.name,
            icon: items.icon,
            rarity: items.rarity,
            tradable: items.tradable,
          })
          .from(items)
          .where(inArray(items.id, chunk)),
        db
          .select()
          .from(pricesCurrent)
          .where(inArray(pricesCurrent.itemId, chunk)),
      ]);
      itemRows.push(...chunkItems);
      priceRows.push(...chunkPrices);
    }
    const priceById = new Map(priceRows.map((row) => [row.itemId, row]));
    let pricesAsOf: string | null = null;
    for (const row of priceRows) {
      const iso = row.updatedAt.toISOString();
      if (pricesAsOf === null || iso > pricesAsOf) pricesAsOf = iso;
    }
    const map = new Map<number, ItemPriceInfo>();
    for (const item of itemRows) {
      const price = priceById.get(item.id);
      map.set(item.id, {
        name: item.name,
        icon: item.icon,
        rarity: item.rarity,
        tradable: item.tradable,
        buyPrice: price?.buyPrice ?? null,
        sellPrice: price?.sellPrice ?? null,
      });
    }
    return { items: map, pricesAsOf, pricesAvailable: true };
  } catch (error) {
    logEvent("error", "account value price lookup failed", {
      errorMessage: error instanceof Error ? error.message : "unknown error",
    });
    return empty;
  }
}

/** Currency display names/icons from the public endpoint; cosmetic. */
async function currencyInfo(
  deps: AccountValueDeps,
  ids: readonly number[],
): Promise<Map<number, { name: string; icon: string | null }>> {
  const info = new Map<number, { name: string; icon: string | null }>();
  if (ids.length === 0) return info;
  try {
    const { items: currencies } = await deps.client.currencies([...ids]);
    for (const currency of currencies) {
      info.set(currency.id, {
        name: currency.name,
        icon: currency.icon ?? null,
      });
    }
  } catch {
    // Fall back to "Currency <id>" below.
  }
  return info;
}

export async function getAccountValue(
  session: AccountSession,
  deps: AccountValueDeps,
): Promise<AccountValueResult> {
  const { client } = deps;
  const token = session.subtoken;
  const has = (scope: AccountScope) => session.scopes.includes(scope);

  const [materialsR, bankR, sharedR, charactersR, walletR] = await Promise.all([
    has("inventories") ? settle(client.accountMaterials(token)) : null,
    has("inventories") ? settle(client.accountBank(token)) : null,
    has("inventories") ? settle(client.accountInventory(token)) : null,
    has("characters") && has("inventories")
      ? settle(client.charactersAll(token))
      : null,
    has("wallet") ? settle(client.accountWallet(token)) : null,
  ]);

  const attempted = [materialsR, bankR, sharedR, charactersR, walletR].filter(
    (result) => result !== null,
  );
  if (
    attempted.length > 0 &&
    attempted.every((result) => !result.ok && isAuthFailure(result.error))
  ) {
    return { status: "session-expired" };
  }

  const logFailure = (label: string, error: unknown) => {
    const message = error instanceof Error ? error.message : "unknown error";
    logEvent("warn", "account value section failed", {
      section: label,
      errorMessage: redactSecrets(message, [token]),
    });
  };

  const sectionStacks = new Map<AccountValueSource, ValueStack[]>();
  const sections: AccountValueSection[] = [];

  const addSection = (
    source: AccountValueSource,
    result: Settled<readonly (Gw2ItemStack | null)[]> | null,
    missingScopeMessage: string,
  ) => {
    const label = ACCOUNT_VALUE_SOURCE_LABELS[source];
    if (result === null) {
      sections.push({
        source,
        label,
        status: "missing-scope",
        message: missingScopeMessage,
        valuation: null,
      });
      return;
    }
    if (!result.ok) {
      logFailure(label, result.error);
      sections.push({
        source,
        label,
        status: "unavailable",
        message: failureMessage(label, result.error),
        valuation: null,
      });
      return;
    }
    sectionStacks.set(source, toStacks(result.value));
    sections.push({
      source,
      label,
      status: "ok",
      message: null,
      valuation: null,
    });
  };

  const inventoriesMessage =
    "Your API key does not grant the 'inventories' permission, so this " +
    "part of your account cannot be read. Reconnect with a key that " +
    "includes inventories to include it.";
  addSection("materials", materialsR, inventoriesMessage);
  addSection("bank", bankR, inventoriesMessage);
  addSection("shared", sharedR, inventoriesMessage);

  // Character bags need both scopes: characters lists them, and the
  // bag contents only come back with inventories.
  const characterStacks: (Gw2ItemStack | null)[] = [];
  if (charactersR?.ok) {
    for (const character of charactersR.value) {
      for (const bag of character.bags ?? []) {
        if (bag) characterStacks.push(...bag.inventory);
      }
    }
  }
  addSection(
    "characters",
    charactersR === null
      ? null
      : charactersR.ok
        ? { ok: true, value: characterStacks }
        : charactersR,
    !has("characters")
      ? "Your API key does not grant the 'characters' permission, so " +
          "character bags cannot be read. Reconnect with a key that " +
          "includes characters and inventories to include them."
      : inventoriesMessage,
  );

  let walletSection: AccountValueWalletSection;
  let walletEntries: {
    currencyId: number;
    name: string;
    icon: string | null;
    slug: string | null;
    amount: number;
  }[] = [];
  if (walletR === null) {
    walletSection = {
      status: "missing-scope",
      message:
        "Your API key does not grant the 'wallet' permission, so wallet " +
        "currencies are not included. Reconnect with a key that includes " +
        "wallet to include them.",
    };
  } else if (!walletR.ok) {
    logFailure("Wallet", walletR.error);
    walletSection = {
      status: "unavailable",
      message: failureMessage("Wallet", walletR.error),
    };
  } else {
    walletSection = { status: "ok", message: null };
    const info = await currencyInfo(
      deps,
      walletR.value.map((entry) => entry.id),
    );
    walletEntries = walletR.value.map((entry) => ({
      currencyId: entry.id,
      name: info.get(entry.id)?.name ?? `Currency ${entry.id}`,
      icon: info.get(entry.id)?.icon ?? null,
      slug: CURRENCY_SLUGS.get(entry.id) ?? null,
      amount: entry.value,
    }));
  }

  const heldIds = [...sectionStacks.values()].flatMap((stacks) =>
    stacks.map((stack) => stack.id),
  );
  const [prices, metadata] = await Promise.all([
    loadItemPrices(deps.db, heldIds),
    // Currency conversion rates from the last compute run; coin is
    // seeded as exactly 1c even before the first run, and a missing
    // database simply leaves other currencies unpriced.
    getComputeMetadata(deps.db).catch(() => null),
  ]);
  const currencyValues = new Map(
    [...(metadata?.currencyValues ?? [])].map(([slug, entry]) => [
      slug,
      entry.value,
    ]),
  );
  // Coin is 1c by definition, even if the metadata read failed.
  if (!currencyValues.has("coin")) {
    currencyValues.set("coin", rationalFromInt(1));
  }

  const valuation = valueAccount({
    sources: Object.fromEntries(sectionStacks),
    items: prices.items,
    wallet: walletEntries,
    currencyValues,
  });
  const valuationBySource = new Map(
    valuation.sources.map((source) => [source.source, source]),
  );
  for (const section of sections) {
    section.valuation = valuationBySource.get(section.source) ?? null;
  }

  return {
    status: "ok",
    accountName: session.accountName,
    fetchedAt: new Date(deps.now()).toISOString(),
    pricesAsOf: prices.pricesAsOf,
    pricesAvailable: prices.pricesAvailable,
    sections,
    walletSection,
    valuation,
  };
}
