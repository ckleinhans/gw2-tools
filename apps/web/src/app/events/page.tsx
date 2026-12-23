import {
  EVENT_INFO,
  EVENT_SCHEDULE_VERSION,
} from "../../../../../packages/core/src/event-schedule-data.js";
import { items } from "@gw2-tools/db";
import { Gw2ApiClient } from "@gw2-tools/gw2-api";
import { asc, inArray } from "drizzle-orm";
import type { Metadata } from "next";

import { WikiAttribution } from "@/components/empty-state";
import {
  EventTimers,
  type RewardCurrency,
  type RewardItem,
} from "@/components/event-timers";
import { getDb } from "@/server/db";
import { safe } from "@/server/safe";
import { NoteCallout } from "@/components/tool-ui";

export const metadata: Metadata = {
  title: "Events",
  description:
    "Guild Wars 2 world boss and map meta events with live countdowns " +
    "in your local time (unofficial).",
};

export const revalidate = 60;

/**
 * Resolve named reward items by exact catalog name so they render
 * with the standard icon/rarity/link formatting. Missing catalog rows
 * (fresh database) just leave those rewards as plain text.
 */
async function loadRewardItems(): Promise<Record<string, RewardItem>> {
  const db = getDb();
  if (!db) return {};
  const names = [
    ...new Set(
      Object.values(EVENT_INFO).flatMap((info) =>
        info.rewards.flatMap((reward) =>
          typeof reward === "string" ? [] : [...(reward.items ?? [])],
        ),
      ),
    ),
  ];
  if (names.length === 0) return {};
  const rows = await db
    .select({
      id: items.id,
      name: items.name,
      icon: items.icon,
      rarity: items.rarity,
    })
    .from(items)
    .where(inArray(items.name, names))
    .orderBy(asc(items.id));
  const byName: Record<string, RewardItem> = {};
  for (const row of rows) byName[row.name] ??= row;
  return byName;
}

/**
 * Wallet currency names/icons from the official API, cached
 * process-wide. Failure just leaves those rewards as plain text.
 */
const currencyCache = new Map<number, RewardCurrency>();
async function loadRewardCurrencies(): Promise<Record<number, RewardCurrency>> {
  const ids = [
    ...new Set(
      Object.values(EVENT_INFO).flatMap((info) =>
        info.rewards.flatMap((reward) =>
          typeof reward === "string"
            ? []
            : (reward.currencies ?? []).map((currency) => currency.id),
        ),
      ),
    ),
  ];
  const missing = ids.filter((id) => !currencyCache.has(id));
  if (missing.length > 0) {
    const { items: currencies } = await new Gw2ApiClient().currencies(missing);
    for (const currency of currencies) {
      currencyCache.set(currency.id, {
        id: currency.id,
        name: currency.name,
        icon: currency.icon ?? null,
      });
    }
  }
  return Object.fromEntries(
    ids.flatMap((id) => {
      const currency = currencyCache.get(id);
      return currency ? [[id, currency]] : [];
    }),
  );
}

export default async function EventsPage() {
  const [rewardItems, rewardCurrencies] = await Promise.all([
    safe("events reward items", loadRewardItems, {}),
    safe("events reward currencies", loadRewardCurrencies, {}),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">Events</h1>
        <p className="max-w-3xl text-muted-foreground">
          World bosses and the big map metas run on a fixed clock: the same UTC
          times every day, on every map. This page turns that clock into your
          local time and counts down to each start, so you can see at a glance
          what is on now and what is worth logging in for next. Times are the
          scheduled start of the main phase, so arriving a few minutes early is
          still a good idea, especially for the hardcore bosses that need an
          organized map.
        </p>
        <p className="max-w-3xl text-muted-foreground">
          New to this? A <strong>world boss</strong> is one big open-world fight
          anyone can walk into. A <strong>meta event</strong> (or
          &ldquo;meta&rdquo;) is a map-wide chain of events that builds toward a
          finale, usually with split groups doing different jobs at once. You do
          not need a party for either: show up, follow the commander tags, and
          do the mechanics. Rewards are mostly daily, so each boss or meta is
          worth doing once a day, and expansion maps need that expansion. Click
          any event name below for what it is and what you can expect to get
          from it.
        </p>
        <p className="max-w-3xl text-muted-foreground">
          A few popular metas are missing on purpose. Dragonfall, Drizzlewood
          Coast, and the Silverwastes advance with each map&apos;s progress
          rather than a global clock, so there is no fixed time to count down
          to; check the map or LFG for those.
        </p>
      </div>

      <EventTimers
        rewardItems={rewardItems}
        rewardCurrencies={rewardCurrencies}
      />

      <NoteCallout title="About this schedule">
        <p>
          The schedule is static data checked against the Guild Wars 2 Wiki on{" "}
          {EVENT_SCHEDULE_VERSION}, not a live feed from the game. It only
          changes when the site is updated, so if ArenaNet ever moves an event,
          this page will be wrong until someone refreshes it. The &ldquo;on
          now&rdquo; window is a rough guide too: a well-organized map finishes
          early, a struggling one runs long.
        </p>
      </NoteCallout>
      <WikiAttribution />
    </div>
  );
}
