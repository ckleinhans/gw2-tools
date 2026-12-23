import { describe, expect, it } from "vitest";

import {
  EVENT_CATEGORY_ORDER,
  EVENT_INFO,
  EVENT_SCHEDULE_VERSION,
  SCHEDULED_EVENTS,
} from "./event-schedule-data.js";
import {
  formatCountdown,
  groupByCategory,
  occurrenceFor,
  parseUtcStart,
  upcomingEvents,
  type ScheduledEvent,
} from "./event-timers.js";

const boss: ScheduledEvent = {
  id: "test-boss",
  name: "Test Boss",
  map: "Test Map",
  category: "World bosses",
  startsUtc: ["00:15", "03:00", "19:00", "23:45"],
  durationMinutes: 30,
};

const at = (iso: string) => new Date(iso);

describe("occurrenceFor", () => {
  it("finds the next start later the same UTC day", () => {
    const occurrence = occurrenceFor(boss, at("2026-12-21T10:00:00Z"));
    expect(occurrence.status).toBe("upcoming");
    expect(occurrence.startsAt.toISOString()).toBe("2026-12-21T19:00:00.000Z");
    expect(occurrence.msUntilStart).toBe(9 * 3_600_000);
  });

  it("wraps to tomorrow's first start after the last start of the day", () => {
    // 23:45 run ended at 00:15, so at 23:59 next day is wrong; use a
    // short window so the wrap is unambiguous.
    const short = { ...boss, durationMinutes: 10 };
    const occurrence = occurrenceFor(short, at("2026-12-21T23:59:00Z"));
    expect(occurrence.status).toBe("upcoming");
    expect(occurrence.startsAt.toISOString()).toBe("2026-12-22T00:15:00.000Z");
    expect(occurrence.msUntilStart).toBe(16 * 60_000);
  });

  it("wraps across a year boundary", () => {
    const short = { ...boss, durationMinutes: 10 };
    const occurrence = occurrenceFor(short, at("2026-12-31T23:59:00Z"));
    expect(occurrence.startsAt.toISOString()).toBe("2027-01-01T00:15:00.000Z");
  });

  it("reports in-progress inside the window, including at the start", () => {
    const atStart = occurrenceFor(boss, at("2026-12-21T19:00:00Z"));
    expect(atStart.status).toBe("in-progress");
    expect(atStart.msUntilStart).toBe(0);
    expect(atStart.msUntilEnd).toBe(30 * 60_000);

    const midway = occurrenceFor(boss, at("2026-12-21T19:20:00Z"));
    expect(midway.status).toBe("in-progress");
    expect(midway.startsAt.toISOString()).toBe("2026-12-21T19:00:00.000Z");
    expect(midway.endsAt.toISOString()).toBe("2026-12-21T19:30:00.000Z");
    expect(midway.msUntilEnd).toBe(10 * 60_000);
  });

  it("is no longer in progress exactly at the end of the window", () => {
    const occurrence = occurrenceFor(boss, at("2026-12-21T19:30:00Z"));
    expect(occurrence.status).toBe("upcoming");
    expect(occurrence.startsAt.toISOString()).toBe("2026-12-21T23:45:00.000Z");
  });

  it("keeps a window that crosses UTC midnight in progress", () => {
    const occurrence = occurrenceFor(boss, at("2026-12-22T00:05:00Z"));
    expect(occurrence.status).toBe("in-progress");
    expect(occurrence.startsAt.toISOString()).toBe("2026-12-21T23:45:00.000Z");
    expect(occurrence.endsAt.toISOString()).toBe("2026-12-22T00:15:00.000Z");
  });

  it("rejects malformed schedules instead of guessing", () => {
    const now = at("2026-12-21T10:00:00Z");
    expect(() => occurrenceFor({ ...boss, startsUtc: [] }, now)).toThrow(
      /no start times/,
    );
    expect(() => occurrenceFor({ ...boss, startsUtc: ["25:00"] }, now)).toThrow(
      /Invalid UTC start/,
    );
    expect(() => occurrenceFor({ ...boss, startsUtc: ["7pm"] }, now)).toThrow(
      /Invalid UTC start/,
    );
    expect(() => occurrenceFor({ ...boss, durationMinutes: 0 }, now)).toThrow(
      /positive duration/,
    );
  });
});

describe("upcomingEvents sorting", () => {
  const event = (
    id: string,
    name: string,
    startsUtc: string[],
    durationMinutes = 30,
  ): ScheduledEvent => ({
    id,
    name,
    map: "Map",
    category: "World bosses",
    startsUtc,
    durationMinutes,
  });

  it("puts in-progress first (soonest to finish), then upcoming by start", () => {
    const now = at("2026-12-21T19:10:00Z");
    const sorted = upcomingEvents(
      [
        event("later", "Later", ["21:00"]),
        event("running-long", "Running Long", ["19:00"], 60),
        event("soon", "Soon", ["19:30"]),
        event("running-short", "Running Short", ["19:05"], 15),
      ],
      now,
    );
    expect(sorted.map((o) => o.event.id)).toEqual([
      "running-short",
      "running-long",
      "soon",
      "later",
    ]);
  });

  it("breaks start-time ties by name for a stable order", () => {
    const now = at("2026-12-21T10:00:00Z");
    const sorted = upcomingEvents(
      [event("b", "Beta", ["12:00"]), event("a", "Alpha", ["12:00"])],
      now,
    );
    expect(sorted.map((o) => o.event.name)).toEqual(["Alpha", "Beta"]);
  });
});

describe("groupByCategory", () => {
  it("keeps the given category order and drops empty groups", () => {
    const now = at("2026-12-21T10:00:00Z");
    const occurrences = upcomingEvents(
      [
        { ...boss, id: "hot", name: "HoT Meta", category: "Heart of Thorns" },
        { ...boss, id: "wb", name: "Boss", category: "World bosses" },
      ],
      now,
    );
    const groups = groupByCategory(occurrences, EVENT_CATEGORY_ORDER);
    expect(groups.map((g) => g.category)).toEqual([
      "World bosses",
      "Heart of Thorns",
    ]);
  });
});

describe("formatCountdown", () => {
  it("formats seconds, minutes, and hours", () => {
    expect(formatCountdown(0)).toBe("0s");
    expect(formatCountdown(45_000)).toBe("45s");
    expect(formatCountdown(12 * 60_000 + 5_000)).toBe("12m 05s");
    expect(formatCountdown(3_600_000 + 5 * 60_000 + 9_000)).toBe("1h 05m 09s");
  });

  it("rounds up so a ticking countdown never shows 0s early", () => {
    expect(formatCountdown(1)).toBe("1s");
    expect(formatCountdown(59_001)).toBe("1m 00s");
    expect(formatCountdown(-5_000)).toBe("0s");
  });
});

describe("bundled schedule data", () => {
  it("is versioned and internally consistent", () => {
    expect(EVENT_SCHEDULE_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const ids = new Set<string>();
    for (const scheduled of SCHEDULED_EVENTS) {
      expect(ids.has(scheduled.id), `duplicate id ${scheduled.id}`).toBe(false);
      ids.add(scheduled.id);
      expect(EVENT_CATEGORY_ORDER).toContain(scheduled.category);
      const minutes = scheduled.startsUtc.map(parseUtcStart);
      expect(minutes).toEqual([...minutes].sort((a, b) => a - b));
      expect(new Set(minutes).size).toBe(minutes.length);
      expect(scheduled.durationMinutes).toBeGreaterThan(0);
    }
  });

  it("covers the core boss rotation and hardcore bosses", () => {
    const byId = new Map(SCHEDULED_EVENTS.map((e) => [e.id, e]));
    // A world boss every 15 minutes through the day.
    const rotation = SCHEDULED_EVENTS.filter(
      (e) => e.category === "World bosses",
    ).flatMap((e) => e.startsUtc);
    expect(new Set(rotation).size).toBe(96);
    expect(byId.get("tequatl-the-sunless")?.startsUtc).toEqual([
      "00:00",
      "03:00",
      "07:00",
      "11:30",
      "16:00",
      "19:00",
    ]);
    expect(byId.get("octovine")?.startsUtc).toContain("01:00");
    expect(byId.get("chak-gerent")?.startsUtc).toContain("00:30");
  });

  it("has plain-language info and rewards for every event", () => {
    for (const scheduled of SCHEDULED_EVENTS) {
      const info = EVENT_INFO[scheduled.id];
      expect(info, `missing info for ${scheduled.id}`).toBeDefined();
      expect(info?.about.length).toBeGreaterThan(20);
      expect(info?.rewards.length).toBeGreaterThan(0);
      expect(info?.wiki.length).toBeGreaterThan(0);
      // Wiki links go to the specific boss/meta page, never just the
      // zone or area the event happens in.
      expect(info?.wiki).not.toBe(scheduled.map);
      for (const reward of info?.rewards ?? []) {
        if (typeof reward !== "string") {
          for (const item of reward.items ?? []) {
            expect(reward.text).toContain(item);
          }
          for (const currency of reward.currencies ?? []) {
            expect(reward.text).toContain(currency.match);
            expect(currency.id).toBeGreaterThan(0);
          }
        }
      }
    }
    expect(Object.keys(EVENT_INFO)).toHaveLength(SCHEDULED_EVENTS.length);
  });

  it("resolves every bundled event at an arbitrary moment", () => {
    const now = at("2026-12-21T18:37:00Z");
    const occurrences = upcomingEvents(SCHEDULED_EVENTS, now);
    expect(occurrences).toHaveLength(SCHEDULED_EVENTS.length);
    for (const occurrence of occurrences) {
      expect(occurrence.endsAt.getTime()).toBeGreaterThan(now.getTime());
    }
  });
});
