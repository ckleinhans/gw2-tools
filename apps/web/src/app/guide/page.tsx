import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { WikiAttribution } from "@/components/empty-state";
import { ToolHeader } from "@/components/tool-ui";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";

export const metadata: Metadata = {
  title: "Guide",
  description:
    "How the unofficial Guild Wars 2 profit tools define cost, profit, " +
    "expected value, and currency values — and where the data comes from.",
};
export const revalidate = 60;

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-xl font-semibold">
        {title}
      </h2>
      <div className="flex max-w-3xl flex-col gap-2 text-muted-foreground">
        {children}
      </div>
    </section>
  );
}

export default async function GuidePage() {
  const freshness = await safe(
    "freshness",
    () => getFreshness(getDb()),
    UNAVAILABLE_FRESHNESS,
  );

  return (
    <div className="flex flex-col gap-6">
      <ToolHeader
        title="Guide"
        description={
          <>
            How the numbers here work, and where they can steer you wrong. The
            short version: everything is worked out from trading post prices,
            prices move, and an “average” return is something you only see after
            many attempts.
          </>
        }
        freshness={freshness}
      />

      <Section id="fees" title="Fees, and which prices we use">
        <p>
          Selling on the trading post costs a 5% listing fee (paid up front,
          again on every relist) plus a 10% exchange fee on completion, each
          rounded up to whole copper. “Sell value” and “net proceeds” on this
          site are after both fees.
        </p>
        <p>
          Unless a page says otherwise, acquisition assumes buy orders: you pay
          1c above the highest existing buy order, and you sell by listing 1c
          below the lowest existing listing. Instant-buy and instant-sell prices
          are worse and are only used where a tool explicitly offers that mode
          (for example the{" "}
          <Link href="/craft" className="underline underline-offset-2">
            craft list
          </Link>
          ).
        </p>
      </Section>

      <Section id="cost" title="Cheapest way to get an item">
        <p>
          For every item the solver compares buying it, crafting it through each
          known recipe (recursively pricing ingredients the same way), forging
          it through deterministic Mystic Forge recipes, and buying it from a
          vendor with account currency. The cheapest feasible route is the
          item&apos;s acquisition cost; craft profit compares the cheapest craft
          route specifically against net sell value.
        </p>
        <p>
          Anonymous assumptions apply: all recipes and disciplines are treated
          as available, and currency ingredients are priced at their opportunity
          cost (below). A route needing a currency with no known conversion
          value is infeasible, never silently free. Item pages show the winning
          route and the alternatives that lost.
        </p>
      </Section>

      <Section id="currencies" title="Currency opportunity cost">
        <p>
          Karma, laurels, spirit shards, and friends are worth what their best
          conversion route yields: vendor offers and exchange recipes are
          evaluated during compute, and the best copper-per-unit route wins.
          Gems are valued at the sell-side exchange quote. See the{" "}
          <Link href="/exchange" className="underline underline-offset-2">
            exchange page
          </Link>{" "}
          for current values and routes.
        </p>
        <p>
          Daily caps and liquidity are not in the data. If a route is capped per
          day, its value is real for the first conversions and optimistic for a
          mountain of currency.
        </p>
      </Section>

      <Section id="ev" title="Expected value (bags, salvage, forge)">
        <p>
          Container, salvage, and gamble figures multiply community-measured
          average yields by item values. They are averages over many attempts
          with real variance: a profitable-on-average bag still loses money on
          most single openings if its value sits in a rare drop. Sample sizes
          are shown where research reported them; small samples mean noisy
          averages. When several sources describe the same drop, they resolve to
          one canonical yield — larger, newer samples win — instead of being
          added together. Guaranteed container contents with an exact quantity
          count as yields; chance contents without measured rates only flag the
          row as partial, since their odds are unknown.
        </p>
        <p>
          Drops that cannot be priced make a row “partial” and suppress its
          profit instead of understating it quietly. The precursor calculator on
          the{" "}
          <Link href="/forge" className="underline underline-offset-2">
            forge page
          </Link>{" "}
          uses published player-research rates with a sensitivity table, because
          ArenaNet does not publish the true odds.
        </p>
      </Section>

      <Section id="freshness" title="How fresh is this data?">
        <p>
          Prices refresh on a rolling cycle and costs recompute after each full
          cycle; every page shows how old its prices and compute are. Early in a
          deployment — empty catalog, first price cycle incomplete, stale
          exchange quote — results are labeled provisional with the reasons,
          rather than presented as settled.
        </p>
        <p>
          Book quantities are order-book depth, not sales. The game does not
          publish completed sales, so units/day figures are estimates from
          listed-quantity changes and are labeled as estimates.
        </p>
      </Section>

      <Section id="gaps" title="Known data gaps">
        <ul className="list-disc flex-col gap-1 pl-5">
          <li>
            Salvage yields depend on research or operator-imported curated data;
            where none is loaded, the page says so instead of showing invented
            numbers. Curated exchange recipes have not been imported yet.
          </li>
          <li>
            Chance-outcome forge tables (precursor gambles) have no schema
            representation; the calculator uses research rates.
          </li>
          <li>
            Craft-everything cannot compute an XP-optimal leveling path without
            discovery/experience data; it shows cost floors per rating band.
          </li>
          <li>
            Account features (owned materials, unlocked recipes) are not part of
            the anonymous tools.
          </li>
        </ul>
      </Section>

      <Section id="sources" title="Sources and notices">
        <p>
          Item, recipe, price, and exchange data come from the official Guild
          Wars 2 API, which does not cover container contents or Mystic Forge
          recipes. Those come primarily from gw2treasures, with the Guild Wars 2
          Wiki as fallback for anything it does not cover; vendor offers and
          measured drop yields come from the wiki. A contents list only says
          what can drop, not how often, so it is never turned into an expected
          value by itself — bag and salvage figures are priced from measured
          average yields instead. Operators can also import curated yield
          files they have the rights to use; every bags/salvage row names its
          sources. Farming benchmarks from the [fast] Farming Community, Peu
          Research Center, and True Farming are useful external cross-checks,
          but their data is not imported here. Item icons are hotlinked from
          ArenaNet&apos;s render CDN; no game assets are bundled with this site.
        </p>
        <WikiAttribution />
        <p>
          Unofficial fansite. Not affiliated with, endorsed, sponsored, or
          approved by ArenaNet LLC or NCSOFT Corporation. © ArenaNet LLC. All
          rights reserved. NCSOFT, ArenaNet, Guild Wars, Guild Wars 2, GW2, and
          all associated logos and designs are trademarks or registered
          trademarks of NCSOFT Corporation.
        </p>
        <p>
          Prices and profit figures are estimates that can change before you act
          on them. Nothing here is financial advice, in-game or otherwise.
        </p>
      </Section>
    </div>
  );
}
