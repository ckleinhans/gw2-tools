import { EVENT_SCHEDULE_VERSION } from "../../../../../packages/core/src/event-schedule-data.js";
import type { Metadata } from "next";

import { WikiAttribution } from "@/components/empty-state";
import { EventTimers } from "@/components/event-timers";
import { NoteCallout } from "@/components/tool-ui";

export const metadata: Metadata = {
  title: "Event timers",
  description:
    "Guild Wars 2 world boss and map meta timers with live countdowns " +
    "in your local time (unofficial).",
};

export default function TimersPage() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">Event timers</h1>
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

      <EventTimers />

      <NoteCallout title="About this schedule">
        <p>
          The schedule is static data checked against the Guild Wars 2 Wiki on{" "}
          {EVENT_SCHEDULE_VERSION}, not a live feed from the game. It only
          changes when the site is updated, so if ArenaNet ever moves a timer,
          this page will be wrong until someone refreshes it. The &ldquo;on
          now&rdquo; window is a rough guide too: a well-organized map finishes
          early, a struggling one runs long.
        </p>
      </NoteCallout>
      <WikiAttribution />
    </div>
  );
}
