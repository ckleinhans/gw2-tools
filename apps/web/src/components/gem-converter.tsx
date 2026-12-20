"use client";

import { coinsToGems, gemQuoteFromApi, gemsToCoins } from "@gw2-tools/core";
import { useMemo, useState } from "react";

import { Money } from "@/components/money";
import { Input } from "@/components/ui/input";
import { formatCount } from "@/lib/format";
import type { GemQuoteDto } from "@/lib/tool-types";

/**
 * Gem <-> gold converter at the latest recorded exchange quotes.
 * Rates are quantity-dependent in game; quotes here were taken at the
 * stated size, so large conversions will differ somewhat.
 */
export function GemConverter({ quotes }: { quotes: GemQuoteDto[] }) {
  const sellQuote = quotes.find((quote) => quote.pair === "gems_to_gold");
  const buyQuote = quotes.find((quote) => quote.pair === "gold_to_gems");
  const [gems, setGems] = useState("400");
  const [gold, setGold] = useState("100");

  const gemsAmount = Math.max(0, Math.floor(Number(gems) || 0));
  const goldCopper = Math.max(0, Math.round((Number(gold) || 0) * 10_000));
  const soldFor = useMemo(
    () =>
      sellQuote
        ? Number(
            gemsToCoins(gemsAmount, gemQuoteFromApi(sellQuote.coinsPerGem)),
          )
        : null,
    [sellQuote, gemsAmount],
  );
  const boughtGems = useMemo(
    () =>
      buyQuote
        ? Number(
            coinsToGems(
              BigInt(goldCopper),
              gemQuoteFromApi(buyQuote.coinsPerGem),
            ),
          )
        : null,
    [buyQuote, goldCopper],
  );

  if (!sellQuote && !buyQuote) {
    return (
      <p className="text-sm text-muted-foreground">
        No gem exchange quote recorded yet — the converter appears once the
        exchange sync job has run.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-end gap-4">
      <div>
        <label
          htmlFor="gem-sell-amount"
          className="mb-1 block text-sm font-medium"
        >
          Sell gems
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="gem-sell-amount"
            type="number"
            min={0}
            value={gems}
            onChange={(event) => setGems(event.target.value)}
            className="w-32"
          />
          <span aria-hidden>→</span>
          <span className="font-medium">
            {soldFor !== null ? <Money copper={soldFor} /> : "no quote"}
          </span>
        </div>
        {sellQuote && (
          <p className="mt-1 text-xs text-muted-foreground">
            at {sellQuote.coinsPerGem.toFixed(2)}c/gem (quoted for{" "}
            {formatCount(sellQuote.quantity)} gems)
          </p>
        )}
      </div>
      <div>
        <label
          htmlFor="gem-buy-amount"
          className="mb-1 block text-sm font-medium"
        >
          Buy gems with gold
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="gem-buy-amount"
            type="number"
            min={0}
            step="any"
            value={gold}
            onChange={(event) => setGold(event.target.value)}
            className="w-32"
          />
          <span aria-hidden>→</span>
          <span className="font-medium tabular-nums">
            {boughtGems !== null
              ? `${formatCount(boughtGems)} gems`
              : "no quote"}
          </span>
        </div>
        {buyQuote && (
          <p className="mt-1 text-xs text-muted-foreground">
            at {buyQuote.coinsPerGem.toFixed(2)}c/gem (quoted for{" "}
            {formatCount(buyQuote.quantity)} copper)
          </p>
        )}
      </div>
    </div>
  );
}
