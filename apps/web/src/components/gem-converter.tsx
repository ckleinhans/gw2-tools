"use client";

import { coinsToGems, gemQuoteFromApi, gemsToCoins } from "@gw2-tools/core";
import { useMemo, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { GoldField, NumberField } from "@/components/filter-form";
import { Money } from "@/components/money";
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
      <EmptyState title="No gem quote yet">
        The converter shows up once exchange rates are in.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-wrap items-end gap-4">
      <NumberField
        label="Sell gems"
        id="gem-sell-amount"
        min={0}
        value={gems}
        onChange={setGems}
        inputClassName="w-32"
        hint={
          sellQuote
            ? `at ${sellQuote.coinsPerGem.toFixed(2)}c/gem (quoted for ${formatCount(sellQuote.quantity)} gems)`
            : undefined
        }
        suffix={
          <>
            <span aria-hidden>→</span>
            <span className="font-medium">
              {soldFor !== null ? <Money copper={soldFor} /> : "no quote"}
            </span>
          </>
        }
      />
      <GoldField
        label="Buy gems with gold"
        id="gem-buy-amount"
        value={gold}
        onChange={setGold}
        inputClassName="w-32"
        hint={
          buyQuote
            ? `at ${buyQuote.coinsPerGem.toFixed(2)}c/gem (quoted for ${formatCount(buyQuote.quantity)} copper)`
            : undefined
        }
        suffix={
          <>
            <span aria-hidden>→</span>
            <span className="font-medium tabular-nums">
              {boughtGems !== null
                ? `${formatCount(boughtGems)} gems`
                : "no quote"}
            </span>
          </>
        }
      />
    </div>
  );
}
