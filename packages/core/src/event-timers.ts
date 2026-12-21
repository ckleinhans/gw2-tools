/**
 * Pure schedule math for fixed-clock events (world bosses and map metas
 * that start at the same UTC times every day). No I/O and no clock of
 * its own: callers pass `now` in, which keeps every case testable and
 * lets the browser tick the countdown without re-fetching anything.
 *
 * An event is a set of UTC start times ("HH:MM", 24-hour) plus a rough
 * duration. The duration is only used to say "this is probably still
 * running"; real maps finish early or late depending on the group.
 */

export interface ScheduledEvent {
  /** Stable slug, unique within a schedule. */
  id: string;
  name: string;
  map: string;
  /** Grouping label, e.g. "World bosses" or "Heart of Thorns". */
  category: string;
  /** Daily start times in UTC, "HH:MM" 24-hour, ascending. */
  startsUtc: readonly string[];
  /** Rough run length in minutes, for the in-progress window. */
  durationMinutes: number;
}

export interface EventOccurrence {
  event: ScheduledEvent;
  /** Start of the current run if in progress, otherwise the next start. */
  startsAt: Date;
  endsAt: Date;
  status: "in-progress" | "upcoming";
  /** Milliseconds until start; 0 while in progress. */
  msUntilStart: number;
  /** Milliseconds until the rough end of the window. */
  msUntilEnd: number;
}

const UTC_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Minutes after UTC midnight for an "HH:MM" start time. Throws if malformed. */
export function parseUtcStart(start: string): number {
  const match = UTC_TIME.exec(start);
  if (!match) {
    throw new Error(`Invalid UTC start time "${start}", expected "HH:MM"`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function validate(event: ScheduledEvent): number[] {
  if (event.startsUtc.length === 0) {
    throw new Error(`Event "${event.id}" has no start times`);
  }
  if (!(event.durationMinutes > 0)) {
    throw new Error(`Event "${event.id}" needs a positive duration`);
  }
  return event.startsUtc.map(parseUtcStart);
}

/**
 * The occurrence that matters at `now`: the run currently in progress
 * if there is one, otherwise the next run to start. Wraps across UTC
 * midnight in both directions, so a 23:45 start with a 30-minute
 * window still reads as in progress at 00:05, and asking after the
 * last start of the day returns tomorrow's first start.
 */
export function occurrenceFor(
  event: ScheduledEvent,
  now: Date,
): EventOccurrence {
  const startMinutes = validate(event);
  const durationMs = event.durationMinutes * 60_000;
  const nowMs = now.getTime();
  const utcMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );

  // Candidate starts from yesterday, today, and tomorrow. Yesterday
  // covers windows that cross midnight; tomorrow covers wraparound
  // after the day's last start.
  let inProgress: number | null = null;
  let next: number | null = null;
  for (const dayOffset of [-1, 0, 1]) {
    for (const minutes of startMinutes) {
      const startMs = utcMidnight + dayOffset * 86_400_000 + minutes * 60_000;
      if (startMs <= nowMs && nowMs < startMs + durationMs) {
        // Keep the latest matching start if windows overlap.
        if (inProgress === null || startMs > inProgress) {
          inProgress = startMs;
        }
      } else if (startMs > nowMs && (next === null || startMs < next)) {
        next = startMs;
      }
    }
  }

  if (inProgress !== null) {
    return {
      event,
      startsAt: new Date(inProgress),
      endsAt: new Date(inProgress + durationMs),
      status: "in-progress",
      msUntilStart: 0,
      msUntilEnd: inProgress + durationMs - nowMs,
    };
  }
  if (next === null) {
    // Unreachable: tomorrow's starts are always after `now`.
    throw new Error(`No occurrence found for event "${event.id}"`);
  }
  return {
    event,
    startsAt: new Date(next),
    endsAt: new Date(next + durationMs),
    status: "upcoming",
    msUntilStart: next - nowMs,
    msUntilEnd: next + durationMs - nowMs,
  };
}

/**
 * Occurrences for a whole schedule at `now`, soonest first. Events
 * already running sort ahead of upcoming ones (soonest to finish
 * first, since those are the ones you can still catch); upcoming
 * events sort by start. Ties break by name so the order is stable.
 */
export function upcomingEvents(
  events: readonly ScheduledEvent[],
  now: Date,
): EventOccurrence[] {
  return events
    .map((event) => occurrenceFor(event, now))
    .sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "in-progress" ? -1 : 1;
      }
      const byTime =
        a.status === "in-progress"
          ? a.endsAt.getTime() - b.endsAt.getTime()
          : a.startsAt.getTime() - b.startsAt.getTime();
      return byTime !== 0 ? byTime : a.event.name.localeCompare(b.event.name);
    });
}

/**
 * Group occurrences by category, keeping the caller's category order
 * and the soonest-first order within each group. Categories with no
 * events are dropped; events in unlisted categories land at the end
 * in first-seen order rather than disappearing.
 */
export function groupByCategory(
  occurrences: readonly EventOccurrence[],
  categoryOrder: readonly string[],
): { category: string; occurrences: EventOccurrence[] }[] {
  const groups = new Map<string, EventOccurrence[]>();
  for (const category of categoryOrder) groups.set(category, []);
  for (const occurrence of occurrences) {
    const group = groups.get(occurrence.event.category);
    if (group) {
      group.push(occurrence);
    } else {
      groups.set(occurrence.event.category, [occurrence]);
    }
  }
  return [...groups.entries()]
    .filter(([, group]) => group.length > 0)
    .map(([category, group]) => ({ category, occurrences: group }));
}

/** "45s", "12m 05s", or "1h 05m 09s" for a live-ticking countdown. */
export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  if (hours > 0) return `${hours}h ${pad(minutes)}m ${pad(seconds)}s`;
  if (minutes > 0) return `${minutes}m ${pad(seconds)}s`;
  return `${seconds}s`;
}
