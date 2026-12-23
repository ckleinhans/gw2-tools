import { exchangeRates } from "@gw2-tools/db";

import type { JobFn } from "../context.js";
import { phaseLogger } from "./pipeline.js";

/**
 * Fixed quote sizes. The exchange rate is quantity-dependent (the API
 * prices the whole block, spread included), so observations are only
 * comparable at a stated size: 800 gems one way, 100 gold
 * (1,000,000 copper) the other — representative block sizes, quoted
 * hourly by the scheduler.
 */
export const EXCHANGE_GEMS_QUANTITY = 800;
export const EXCHANGE_COINS_QUANTITY = 1_000_000; // 100 gold in copper

/**
 * Record both gem-exchange directions in `exchange_rates`.
 * `quantity` is the quoted input amount (gems for `gems_to_gold`,
 * copper for `gold_to_gems`); `coins_per_gem` is the API's rate.
 */
export const syncExchange: JobFn = async (ctx) => {
  const progress = phaseLogger(ctx, "sync-exchange");
  const [gemsToCoins, coinsToGems] = await Promise.all([
    ctx.api.gemsToCoins(EXCHANGE_GEMS_QUANTITY),
    ctx.api.coinsToGems(EXCHANGE_COINS_QUANTITY),
  ]);
  for (const [label, quote] of [
    ["gemsToCoins", gemsToCoins],
    ["coinsToGems", coinsToGems],
  ] as const) {
    if (!Number.isFinite(quote.coins_per_gem) || quote.coins_per_gem <= 0) {
      throw new Error(
        `exchange quote ${label} has invalid coins_per_gem ${quote.coins_per_gem}`,
      );
    }
  }
  progress("quotes-fetched");
  const now = ctx.now();
  await ctx.db.insert(exchangeRates).values([
    {
      pair: "gems_to_gold",
      quantity: EXCHANGE_GEMS_QUANTITY,
      coinsPerGem: gemsToCoins.coins_per_gem,
      recordedAt: now,
    },
    {
      pair: "gold_to_gems",
      quantity: EXCHANGE_COINS_QUANTITY,
      coinsPerGem: coinsToGems.coins_per_gem,
      recordedAt: now,
    },
  ]);
  return {
    rowsProcessed: 2,
    details: {
      gemsToGold: {
        quantityGems: EXCHANGE_GEMS_QUANTITY,
        coinsPerGem: gemsToCoins.coins_per_gem,
        coinsReceived: gemsToCoins.quantity,
      },
      goldToGems: {
        quantityCoins: EXCHANGE_COINS_QUANTITY,
        coinsPerGem: coinsToGems.coins_per_gem,
        gemsReceived: coinsToGems.quantity,
      },
    },
  };
};
