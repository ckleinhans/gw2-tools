"use client";

import { useEffect, useState } from "react";

import {
  formatResetCountdown,
  msUntilDailyReset,
  nextDailyResetUtc,
} from "@/lib/daily-crafting";

/**
 * Live countdown to the next daily reset (midnight UTC). The server
 * passes its clock as the starting point so the first render matches
 * the HTML; after that it ticks once a second on the reader's clock.
 * When the countdown runs out it rolls straight into the next day,
 * which is also the moment the done marks on the page go stale, so
 * the label says to refresh rather than pretending they updated.
 */
export function DailyCraftingCountdown({
  serverNowIso,
}: {
  serverNowIso: string;
}) {
  const [now, setNow] = useState(() => new Date(serverNowIso));
  const [rolledOver, setRolledOver] = useState(false);

  useEffect(() => {
    const start = new Date(serverNowIso).getTime();
    const timer = setInterval(() => {
      const next = new Date();
      if (nextDailyResetUtc(new Date(start)).getTime() <= next.getTime()) {
        setRolledOver(true);
      }
      setNow(next);
    }, 1000);
    return () => clearInterval(timer);
  }, [serverNowIso]);

  const reset = nextDailyResetUtc(now);
  return (
    <p className="text-sm text-muted-foreground">
      Daily reset in{" "}
      <span className="font-medium tabular-nums text-foreground">
        {formatResetCountdown(msUntilDailyReset(now))}
      </span>{" "}
      (<time dateTime={reset.toISOString()}>00:00 UTC</time>). Cooldowns come
      back then, for everyone at once.
      {rolledOver && (
        <> Reset just happened, so refresh the page for today&apos;s marks.</>
      )}
    </p>
  );
}
