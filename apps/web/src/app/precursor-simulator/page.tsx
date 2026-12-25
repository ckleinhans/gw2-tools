import type { Metadata } from "next";
import Link from "next/link";

import { PrecursorSimulator } from "@/components/precursor-simulator";
import { PageHeader, SectionHeading } from "@/components/tool-ui";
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
      <PageHeader
        title="Precursor simulator"
        descriptionClassName="max-w-3xl"
        description={
          <>
            Session odds for precursor forging at an estimated 0.83% per forge;
            each attempt is independent. Enter your own prices. Deterministic
            recipes are on the{" "}
            <Link href="/forge" className="underline underline-offset-2">
              Mystic Forge page
            </Link>
            .
          </>
        }
      />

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
        <SectionHeading id="sim-how-to-read">
          How to read these numbers
        </SectionHeading>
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
