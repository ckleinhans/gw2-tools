"use client";

import {
  EVENT_CATEGORY_ORDER,
  SCHEDULED_EVENTS,
} from "../../../../packages/core/src/event-schedule-data.js";
import {
  formatCountdown,
  groupByCategory,
  upcomingEvents,
  type EventOccurrence,
} from "../../../../packages/core/src/event-timers.js";
import { useMemo, useSyncExternalStore } from "react";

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

export function EventTimers() {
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

  const countdownCell = (occurrence: EventOccurrence) =>
    occurrence.status === "in-progress" ? (
      <span className="inline-flex items-center gap-2">
        <Badge>On now</Badge>
        <span className="tabular-nums">
          ends in {formatCountdown(occurrence.msUntilEnd)}
        </span>
      </span>
    ) : (
      <span className="tabular-nums">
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
          <ul className="flex flex-col gap-2">
            {upNext.map((occurrence) => (
              <li
                key={occurrence.event.id}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
              >
                <span className="font-medium">{occurrence.event.name}</span>
                <span className="text-sm text-muted-foreground">
                  {occurrence.event.map}
                </span>
                <span className="ml-auto flex items-baseline gap-3 text-sm">
                  <time dateTime={occurrence.startsAt.toISOString()}>
                    {localTime.format(occurrence.startsAt)}
                  </time>
                  {countdownCell(occurrence)}
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      {groups.map(({ category, occurrences: group }) => (
        <section
          key={category}
          aria-labelledby={`timers-${category.replaceAll(" ", "-").toLowerCase()}`}
          className="flex flex-col gap-3"
        >
          <h2
            id={`timers-${category.replaceAll(" ", "-").toLowerCase()}`}
            className="text-xl font-semibold"
          >
            {category}
          </h2>
          <div className="overflow-hidden rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Event</TableHead>
                  <TableHead>Map</TableHead>
                  <TableHead>Next start (your time)</TableHead>
                  <TableHead>UTC</TableHead>
                  <TableHead className="text-right">Countdown</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {group.map((occurrence) => (
                  <TableRow key={occurrence.event.id}>
                    <TableCell className="font-medium">
                      {occurrence.event.name}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {occurrence.event.map}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <time dateTime={occurrence.startsAt.toISOString()}>
                        {localTime.format(occurrence.startsAt)}
                      </time>
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">
                      {utcTime.format(occurrence.startsAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      {countdownCell(occurrence)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      ))}
    </div>
  );
}
