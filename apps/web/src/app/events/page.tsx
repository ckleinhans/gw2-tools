import {
  EVENT_INFO,
  EVENT_SCHEDULE_VERSION,
} from "../../../../../packages/core/src/event-schedule-data.js";
import { items } from "@gw2-tools/db";
import { asc, inArray } from "drizzle-orm";
import type { Metadata } from "next";

import { WikiAttribution } from "@/components/empty-state";
import { EventTimers, type RewardItem } from "@/components/event-timers";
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

export default async function EventsPage() {
  const rewardItems = await safe("events reward items", loadRewardItems, {});
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">Events</h1>
        <p className="max-w-3xl text-muted-foreground">
          World bosses and map metas on a fixed daily clock, in your local time
          with countdowns. A world boss is one big fight; a meta is a map-wide
          event chain. No party needed, rewards are mostly daily, and
          progress-based metas have no fixed time, so they are omitted. Click an
          event for details.
        </p>
      </div>

      <EventTimers rewardItems={rewardItems} />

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
