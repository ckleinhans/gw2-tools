"use client";

import {
  EVENT_CATEGORY_ORDER,
  EVENT_INFO,
  SCHEDULED_EVENTS,
} from "../../../../packages/core/src/event-schedule-data.js";
import {
  formatCountdown,
  groupByCategory,
  upcomingEvents,
  type EventOccurrence,
} from "../../../../packages/core/src/event-timers.js";
import {
  Fragment,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { CurrencyLabel, ItemLink } from "@/components/item-link";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/**
 * Live countdowns for the fixed UTC event schedule, shown in the
 * reader's own timezone. The schedule itself is static data from
 * packages/core; only "now" comes from the browser clock.
 *
 * The server snapshot is null, so the server render and the first
 * client render agree (a plain list of what's covered, no times).
 * After hydration the browser clock takes over and ticks once a
 * second. Rendering a server-computed countdown instead would
 * hydrate with a different value than the browser computes, which
 * React rightly complains about.
 */

// Shared one-second clock. The snapshot is cached and only moves when
// the interval fires, so getSnapshot stays stable between ticks.
let clockSnapshotMs = 0;

function subscribeToClock(onTick: () => void): () => void {
  clockSnapshotMs = Math.floor(Date.now() / 1000) * 1000;
  const timer = setInterval(() => {
    clockSnapshotMs = Math.floor(Date.now() / 1000) * 1000;
    onTick();
  }, 1000);
  return () => clearInterval(timer);
}

function clockSnapshot(): number {
  if (clockSnapshotMs === 0) {
    clockSnapshotMs = Math.floor(Date.now() / 1000) * 1000;
  }
  return clockSnapshotMs;
}

function serverClockSnapshot(): null {
  return null;
}

export interface RewardItem {
  id: number;
  name: string;
  icon: string | null;
  rarity: string | null;
}

export interface RewardCurrency {
  id: number;
  name: string;
  icon: string | null;
}

/**
 * Reward text with named catalog items and wallet currencies in
 * standard formatting. Anything unresolved (fresh database, API
 * down) stays plain text, as does generic loot.
 */
function RewardText({
  reward,
  rewardItems,
  rewardCurrencies,
}: {
  reward:
    | string
    | {
        text: string;
        items?: readonly string[];
        currencies?: readonly { id: number; match: string }[];
      };
  rewardItems: Readonly<Record<string, RewardItem>>;
  rewardCurrencies: Readonly<Record<number, RewardCurrency>>;
}) {
  if (typeof reward === "string") return <>{reward}</>;
  type Match = { at: number; length: number; node: ReactNode };
  const matches: Match[] = [];
  for (const name of reward.items ?? []) {
    const item = rewardItems[name];
    const at = reward.text.indexOf(name);
    if (!item || at < 0) continue;
    // Reward text often pluralizes the item ("Casino Coins"); the link
    // shows the catalog name, so swallow the trailing plural "s".
    const length =
      name.length + (reward.text[at + name.length] === "s" ? 1 : 0);
    matches.push({
      at,
      length,
      node: (
        <ItemLink
          key={`item-${name}-${at}`}
          id={item.id}
          name={item.name}
          icon={item.icon}
          rarity={item.rarity}
          iconSize={18}
          className="inline-flex min-h-0 max-w-none gap-1 align-middle"
        />
      ),
    });
  }
  for (const { id, match } of reward.currencies ?? []) {
    const currency = rewardCurrencies[id];
    const at = reward.text.indexOf(match);
    if (!currency || at < 0) continue;
    matches.push({
      at,
      length: match.length,
      node: (
        <CurrencyLabel
          key={`currency-${id}-${at}`}
          name={match}
          icon={currency.icon}
          iconSize={18}
          className="gap-1 align-middle font-medium text-foreground"
        />
      ),
    });
  }
  if (matches.length === 0) return <>{reward.text}</>;
  matches.sort((a, b) => a.at - b.at);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { at, length, node } of matches) {
    if (at < cursor) continue;
    parts.push(reward.text.slice(cursor, at));
    parts.push(node);
    cursor = at + length;
  }
  parts.push(reward.text.slice(cursor));
  return <>{parts}</>;
}

function EventDetails({
  eventId,
  rewardItems,
  rewardCurrencies,
}: {
  eventId: string;
  rewardItems: Readonly<Record<string, RewardItem>>;
  rewardCurrencies: Readonly<Record<number, RewardCurrency>>;
}) {
  const info = EVENT_INFO[eventId];
  if (!info) return null;
  return (
    <div className="flex flex-col gap-2 py-1 text-sm">
      <p>{info.about}</p>
      <div>
        <p className="font-medium">Expected rewards</p>
        <ul className="list-disc pl-5 text-muted-foreground">
          {info.rewards.map((reward) => (
            <li key={typeof reward === "string" ? reward : reward.text}>
              <RewardText
                reward={reward}
                rewardItems={rewardItems}
                rewardCurrencies={rewardCurrencies}
              />
            </li>
          ))}
        </ul>
      </div>
      {info.tip ? <p className="text-muted-foreground">{info.tip}</p> : null}
      <p>
        <a
          href={`https://wiki.guildwars2.com/wiki/${encodeURIComponent(info.wiki.replaceAll(" ", "_"))}`}
          target="_blank"
          rel="noreferrer"
          className="font-medium underline-offset-4 hover:underline"
        >
          {info.wiki} on the Guild Wars 2 Wiki
        </a>
      </p>
    </div>
  );
}

function EventName({ name, expanded }: { name: string; expanded: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-1 font-medium">
      <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
      <span className="group-hover:underline">{name}</span>
    </span>
  );
}

function EventNameButton({
  toggleKey,
  name,
  expanded,
  onToggle,
}: {
  toggleKey: string;
  name: string;
  expanded: boolean;
  onToggle: (toggleKey: string) => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      title="Show event info and expected rewards"
      onClick={(event) => {
        // The whole table row is clickable too; don't toggle twice.
        event.stopPropagation();
        onToggle(toggleKey);
      }}
      className="group rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <EventName name={name} expanded={expanded} />
    </button>
  );
}

export function EventTimers({
  rewardItems = {},
  rewardCurrencies = {},
}: {
  rewardItems?: Readonly<Record<string, RewardItem>>;
  rewardCurrencies?: Readonly<Record<number, RewardCurrency>>;
}) {
  // Expansion is keyed per listing instance, not per event: the same
  // event appears in "Up next" and again in its category table, and
  // expanding one copy must not expand the other.
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const toggle = (toggleKey: string) =>
    setExpandedKey((current) => (current === toggleKey ? null : toggleKey));
  const nowMs = useSyncExternalStore(
    subscribeToClock,
    clockSnapshot,
    serverClockSnapshot,
  );
  const now = useMemo(() => (nowMs === null ? null : new Date(nowMs)), [nowMs]);

  const occurrences = useMemo(
    () => (now ? upcomingEvents(SCHEDULED_EVENTS, now) : null),
    [now],
  );

  if (!now || !occurrences) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true">
        <p className="text-sm text-muted-foreground">
          Loading countdowns in your local time…
        </p>
        {EVENT_CATEGORY_ORDER.map((category) => (
          <section key={category} className="flex flex-col gap-2">
            <h2 className="text-xl font-semibold">{category}</h2>
            <ul className="text-sm text-muted-foreground">
              {SCHEDULED_EVENTS.filter((e) => e.category === category).map(
                (event) => (
                  <li key={event.id}>
                    {event.name} · {event.map}
                  </li>
                ),
              )}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  const localTime = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  const utcTime = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  });
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const groups = groupByCategory(occurrences, EVENT_CATEGORY_ORDER);
  const upNext = occurrences.slice(0, 6);

  const countdownCell = (occurrence: EventOccurrence, alignEnd = false) =>
    occurrence.status === "in-progress" ? (
      <span
        className={`inline-flex flex-col gap-1 whitespace-nowrap sm:flex-row sm:items-center sm:gap-2 ${alignEnd ? "items-end" : "items-start"}`}
      >
        <Badge className="shrink-0 whitespace-nowrap">On now</Badge>
        <span className="whitespace-nowrap tabular-nums">
          ends in {formatCountdown(occurrence.msUntilEnd)}
        </span>
      </span>
    ) : (
      <span className="whitespace-nowrap tabular-nums">
        in {formatCountdown(occurrence.msUntilStart)}
      </span>
    );

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Up next</CardTitle>
          <CardDescription>
            Soonest first, in your local time ({timeZone}). Events already
            running come first, since those are the ones you can still catch.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col divide-y divide-border">
            {upNext.map((occurrence) => {
              const toggleKey = `up-next:${occurrence.event.id}`;
              const expanded = expandedKey === toggleKey;
              return (
                <li key={occurrence.event.id} className="flex flex-col">
                  {/* The whole row is one button, so the full row is
                      the touch/keyboard target. Compact two columns:
                      name with the map tucked directly under it on
                      the left; start time and the On now badge on
                      one line with the countdown under them on the
                      right. Expanded detail sits outside the button,
                      so its links never toggle collapse. */}
                  <button
                    type="button"
                    aria-expanded={expanded}
                    title="Show event info and expected rewards"
                    onClick={() => toggle(toggleKey)}
                    className="group -mx-2 grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex min-w-0 flex-col leading-tight">
                      <EventName
                        name={occurrence.event.name}
                        expanded={expanded}
                      />
                      <span className="pl-4 text-xs text-muted-foreground">
                        {occurrence.event.map}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-0.5 justify-self-end text-sm leading-tight">
                      <span className="inline-flex items-center gap-2">
                        <time
                          className="whitespace-nowrap tabular-nums"
                          dateTime={occurrence.startsAt.toISOString()}
                        >
                          {localTime.format(occurrence.startsAt)}
                        </time>
                        {occurrence.status === "in-progress" ? (
                          <Badge className="shrink-0 whitespace-nowrap">
                            On now
                          </Badge>
                        ) : null}
                      </span>
                      <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                        {occurrence.status === "in-progress"
                          ? `ends in ${formatCountdown(occurrence.msUntilEnd)}`
                          : `in ${formatCountdown(occurrence.msUntilStart)}`}
                      </span>
                    </span>
                  </button>
                  {expanded ? (
                    <EventDetails
                      eventId={occurrence.event.id}
                      rewardItems={rewardItems}
                      rewardCurrencies={rewardCurrencies}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {groups.map(({ category, occurrences: group }) => (
        <section
          key={category}
          aria-labelledby={`events-${category.replaceAll(" ", "-").toLowerCase()}`}
          className="flex flex-col gap-3"
        >
          <h2
            id={`events-${category.replaceAll(" ", "-").toLowerCase()}`}
            className="text-xl font-semibold"
          >
            {category}
          </h2>
          <div className="min-w-0 max-w-full overflow-clip rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Event</TableHead>
                  <TableHead className="hidden sm:table-cell">Map</TableHead>
                  <TableHead>
                    <span className="sm:hidden">Starts</span>
                    <span className="hidden sm:inline">
                      Next start (your time)
                    </span>
                  </TableHead>
                  <TableHead className="hidden sm:table-cell">UTC</TableHead>
                  <TableHead className="text-right">Countdown</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {group.map((occurrence) => {
                  const toggleKey = `category:${category}:${occurrence.event.id}`;
                  const expanded = expandedKey === toggleKey;
                  return (
                    <Fragment key={occurrence.event.id}>
                      {/* Whole row toggles expansion (the name button
                          covers keyboard use and stops propagation so
                          it doesn't toggle twice). No separator between
                          an expanded header row and its detail row; the
                          detail row keeps the bottom border before the
                          next event, and clicks on detail links don't
                          toggle because that row has no handler. */}
                      <TableRow
                        onClick={() => toggle(toggleKey)}
                        title="Show event info and expected rewards"
                        className={`group cursor-pointer ${expanded ? "border-b-0" : ""}`}
                      >
                        <TableCell>
                          <EventNameButton
                            toggleKey={toggleKey}
                            name={occurrence.event.name}
                            expanded={expanded}
                            onToggle={toggle}
                          />
                          <span className="block text-xs text-muted-foreground sm:hidden">
                            {occurrence.event.map}
                          </span>
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground sm:table-cell">
                          {occurrence.event.map}
                        </TableCell>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          <time dateTime={occurrence.startsAt.toISOString()}>
                            {localTime.format(occurrence.startsAt)}
                          </time>
                        </TableCell>
                        <TableCell className="hidden whitespace-nowrap tabular-nums text-muted-foreground sm:table-cell">
                          {utcTime.format(occurrence.startsAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          {countdownCell(occurrence, true)}
                        </TableCell>
                      </TableRow>
                      {expanded ? (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={5} className="pt-0">
                            <EventDetails
                              eventId={occurrence.event.id}
                              rewardItems={rewardItems}
                              rewardCurrencies={rewardCurrencies}
                            />
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </section>
      ))}
    </div>
  );
}
