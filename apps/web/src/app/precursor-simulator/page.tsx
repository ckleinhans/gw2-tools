import type { Metadata } from "next";
import Link from "next/link";

import { PrecursorSimulator } from "@/components/precursor-simulator";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Precursor simulator",
  description:
    "What chasing a precursor in the Mystic Forge really looks like: " +
    "expected value, odds over a session, bankroll ruin risk, and " +
    "seeded simulated chases, using the 0.83% player-research estimate " +
    "(unofficial).",
};

export default function PrecursorSimulatorPage() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">
          Precursor simulator
        </h1>
        <p className="max-w-3xl text-muted-foreground">
          Throwing four exotic weapons into the Mystic Forge and hoping a
          precursor comes out is a gamble with a long memory for nobody: each
          forge rolls the same small chance, however many have failed before it.
          This page shows what that means for a whole session, not just the
          average forge. The default chance, 0.83% per forge, is a
          player-research estimate for four same-type exotics; older estimates
          put it nearer 0.72%, and ArenaNet publishes neither. Change it and see
          how much the answer moves.
        </p>
        <p className="max-w-3xl text-muted-foreground">
          Prices here are yours to enter, so there is nothing to go stale. For
          deterministic forge recipes and a quicker expected-value check, see
          the{" "}
          <Link href="/forge" className="underline underline-offset-2">
            Mystic Forge page
          </Link>
          .
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Simulate a chase</CardTitle>
          <CardDescription>
            Exact odds and bankroll risk first, then ten thousand replayed
            chases with a seed you can share. Expected value is an average over
            many precursors, never a guarantee for one session.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PrecursorSimulator />
        </CardContent>
      </Card>

      <section
        aria-labelledby="sim-how-to-read"
        className="flex flex-col gap-2"
      >
        <h2 id="sim-how-to-read" className="text-xl font-semibold">
          How to read these numbers
        </h2>
        <div className="flex max-w-3xl flex-col gap-2 text-muted-foreground">
          <p>
            Start with the bankroll section, not the expected profit. The
            question that ends chases is whether the gold lasts until a
            precursor shows up, and at under 1% per forge the unlucky tail is
            measured in hundreds of attempts.
          </p>
          <p>
            The median chase is much shorter than the average chase, because a
            minority of very long chases drag the average up. Planning around
            the average means planning to be luckier than half the people who
            try.
          </p>
          <p>
            In the simulated chases, compare the median profit with the average
            profit. When they disagree, believe the median about a single
            session and the average only about a long run of sessions you may
            not have the bankroll to reach.
          </p>
        </div>
      </section>
    </div>
  );
}
