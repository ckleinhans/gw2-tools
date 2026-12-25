"use client";

import { useMemo, useState, type ReactNode } from "react";

import {
  analyticPrecursorSim,
  copperToNumber,
  monteCarloPrecursorSim,
  roundCopper,
  type Rational,
} from "@gw2-tools/core";

import { Money } from "@/components/money";
import { NoteCallout } from "@/components/tool-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TableScroll } from "@/components/ui/table-scroll";
import { formatCount } from "@/lib/format";

/**
 * Precursor chase simulator: closed-form odds and bankroll risk from
 * core, next to a seeded Monte Carlo replay of the same chase. The
 * 0.83% default chance is a player-research estimate (older estimates
 * put it nearer 0.72%); ArenaNet does not publish the rate, so the
 * chance is an input and the copy says so wherever it matters.
 */

const TRIALS = 10_000;
const MAX_ATTEMPTS = 2_000;

const DEFAULTS = {
  forgeCostGold: "4",
  precursorGold: "500",
  consolationGold: "0.8",
  chancePercent: "0.83",
  attempts: "120",
  bankrollGold: "500",
  seed: "42",
};

function parseGold(value: string): number {
  const gold = Number(value);
  return Number.isFinite(gold) && gold > 0 ? Math.round(gold * 10_000) : 0;
}

function toCopper(value: Rational): number {
  return copperToNumber(roundCopper(value));
}

function percent(fraction: number, digits = 1): string {
  return `${(fraction * 100).toFixed(digits)}%`;
}

function Field({
  id,
  label,
  value,
  onChange,
  min,
  max,
  step = "any",
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
  step?: string;
  hint?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-36"
      />
      {hint && (
        <p className="mt-1 max-w-44 text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

function StatGrid({
  entries,
}: {
  entries: { label: string; value: ReactNode }[];
}) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {entries.map((entry) => (
        <div key={entry.label} className="rounded-xl border px-3 py-2">
          <dt className="text-xs text-muted-foreground">{entry.label}</dt>
          <dd className="mt-0.5 font-medium tabular-nums">{entry.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PrecursorSimulator() {
  const [forgeCostGold, setForgeCostGold] = useState(DEFAULTS.forgeCostGold);
  const [precursorGold, setPrecursorGold] = useState(DEFAULTS.precursorGold);
  const [consolationGold, setConsolationGold] = useState(
    DEFAULTS.consolationGold,
  );
  const [chancePercent, setChancePercent] = useState(DEFAULTS.chancePercent);
  const [attemptsText, setAttemptsText] = useState(DEFAULTS.attempts);
  const [bankrollGold, setBankrollGold] = useState(DEFAULTS.bankrollGold);
  const [seedText, setSeedText] = useState(DEFAULTS.seed);

  const inputs = useMemo(() => {
    const chance = Number(chancePercent) / 100;
    return {
      forgeCostCopper: parseGold(forgeCostGold),
      precursorValueCopper: parseGold(precursorGold),
      consolationValueCopper: parseGold(consolationGold),
      chance: Number.isFinite(chance)
        ? Math.min(Math.max(chance, 0.000001), 1)
        : 0.0083,
      attempts: Math.min(
        MAX_ATTEMPTS,
        Math.max(1, Math.floor(Number(attemptsText) || 1)),
      ),
      bankrollCopper: parseGold(bankrollGold),
    };
  }, [
    forgeCostGold,
    precursorGold,
    consolationGold,
    chancePercent,
    attemptsText,
    bankrollGold,
  ]);

  const seed = Math.floor(Number(seedText) || 0);
  const analytic = useMemo(() => analyticPrecursorSim(inputs), [inputs]);
  const sim = useMemo(
    () => monteCarloPrecursorSim(inputs, { trials: TRIALS, seed }),
    [inputs, seed],
  );

  const percentileRows = [
    {
      label: "Luckiest 10% done by",
      forges: analytic.forgesToFirstPercentiles.p10,
    },
    { label: "25% done by", forges: analytic.forgesToFirstPercentiles.p25 },
    {
      label: "Half done by (median)",
      forges: analytic.forgesToFirstPercentiles.p50,
    },
    { label: "75% done by", forges: analytic.forgesToFirstPercentiles.p75 },
    { label: "90% done by", forges: analytic.forgesToFirstPercentiles.p90 },
    { label: "95% done by", forges: analytic.forgesToFirstPercentiles.p95 },
    { label: "99% done by", forges: analytic.forgesToFirstPercentiles.p99 },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start gap-3">
        <Field
          id="sim-forge-cost"
          label="Forge cost (gold)"
          value={forgeCostGold}
          onChange={setForgeCostGold}
          min={0}
          hint="All four input weapons together."
        />
        <Field
          id="sim-precursor-value"
          label="Precursor value (gold)"
          value={precursorGold}
          onChange={setPrecursorGold}
          min={0}
          hint="What it is worth to you, after fees if selling."
        />
        <Field
          id="sim-consolation"
          label="Failed forge returns (gold)"
          value={consolationGold}
          onChange={setConsolationGold}
          min={0}
          hint="Sell, salvage, or re-forge value of the weapon you get back."
        />
        <Field
          id="sim-chance"
          label="Precursor chance % / forge"
          value={chancePercent}
          onChange={setChancePercent}
          min={0.0001}
          max={100}
          hint="0.83% is a player-research estimate, not a published rate. Older estimates say ~0.72%."
        />
        <Field
          id="sim-attempts"
          label="Planned forges"
          value={attemptsText}
          onChange={setAttemptsText}
          min={1}
          max={MAX_ATTEMPTS}
          step="1"
        />
        <Field
          id="sim-bankroll"
          label="Bankroll (gold)"
          value={bankrollGold}
          onChange={setBankrollGold}
          min={0}
          hint="Gold you can afford to watch disappear."
        />
        <Field
          id="sim-seed"
          label="Simulation seed"
          value={seedText}
          onChange={setSeedText}
          step="1"
          hint="Same seed, same simulated chases."
        />
      </div>

      <section
        aria-labelledby="sim-analytic-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="sim-analytic-heading" className="text-xl font-semibold">
          The math, exactly
        </h2>
        <StatGrid
          entries={[
            {
              label: "Expected value / forge",
              value: (
                <Money copper={toCopper(analytic.expectedValuePerForge)} />
              ),
            },
            {
              label: "Expected profit / forge",
              value: (
                <Money
                  copper={toCopper(analytic.expectedProfitPerForge)}
                  signed
                />
              ),
            },
            {
              label: `Expected profit over ${formatCount(inputs.attempts)} forges`,
              value: (
                <Money copper={toCopper(analytic.expectedProfitTotal)} signed />
              ),
            },
            {
              label: "Break-even chance",
              value:
                analytic.breakEvenChance === null
                  ? "never breaks even"
                  : percent(analytic.breakEvenChance, 2),
            },
            {
              label: `Chance of at least one in ${formatCount(inputs.attempts)}`,
              value: percent(analytic.probabilityAtLeastOne),
            },
            {
              label: `Chance of none in ${formatCount(inputs.attempts)}`,
              value: percent(analytic.probabilityNone),
            },
            {
              label: "Expected precursors",
              value: analytic.expectedPrecursors.toFixed(2),
            },
            {
              label: "Chance of ending in profit",
              value: percent(analytic.probabilityProfitable),
            },
            {
              label: "Average forges to first precursor",
              value: formatCount(Math.round(analytic.expectedForgesToFirst)),
            },
            {
              label: "Median forges to first precursor",
              value: formatCount(analytic.forgesToFirstPercentiles.p50),
            },
            {
              label: "Expected net cost per precursor",
              value: (
                <Money copper={toCopper(analytic.expectedNetCostToFirst)} />
              ),
            },
            {
              label: "Typical swing / forge (std. dev.)",
              value: (
                <Money
                  copper={Math.round(analytic.profitStdDevPerForgeCopper)}
                />
              ),
            },
          ]}
        />
        <p className="text-sm text-muted-foreground">
          Expected value is an average over a huge number of forges. It is not a
          promise about your next session, and a positive expected profit does
          not make a single chase likely to pay off. The swing on one forge
          dwarfs the average: that gap is the gamble.
        </p>
      </section>

      <section
        aria-labelledby="sim-percentiles-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="sim-percentiles-heading" className="text-xl font-semibold">
          How long a chase can run
        </h2>
        <TableScroll className="rounded-xl border">
          <table className="w-full border-separate border-spacing-0 caption-bottom text-sm">
            <caption className="px-3 py-2 text-left font-medium">
              Forges to the first precursor, and what you have spent if it lands
              exactly then
            </caption>
            <thead className="sm:sticky sm:top-0 sm:z-20">
              <tr className="border-b">
                <th className="sticky top-[var(--site-header-height)] z-20 bg-card bg-clip-padding px-3 sm:top-0 py-2 text-left font-medium text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]">
                  Chase
                </th>
                <th className="sticky top-[var(--site-header-height)] z-20 bg-card bg-clip-padding px-3 sm:top-0 py-2 text-right font-medium text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]">
                  Forges
                </th>
                <th className="sticky top-[var(--site-header-height)] z-20 bg-card bg-clip-padding px-3 sm:top-0 py-2 text-right font-medium text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]">
                  Net spend by then
                </th>
              </tr>
            </thead>
            <tbody>
              {percentileRows.map((row) => (
                <tr key={row.label} className="border-b last:border-0">
                  <td className="px-3 py-2">{row.label}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatCount(row.forges)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Money
                      copper={
                        row.forges * inputs.forgeCostCopper -
                        (row.forges - 1) * inputs.consolationValueCopper
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        <p className="text-sm text-muted-foreground">
          Half of chases finish by the median, but the unlucky tail is long: one
          chase in ten runs past the 90% line, and there is no forge count where
          a precursor becomes due. Every forge rolls the same chance, however
          many have failed before it.
        </p>
      </section>

      <section
        aria-labelledby="sim-bankroll-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="sim-bankroll-heading" className="text-xl font-semibold">
          Bankroll risk
        </h2>
        <StatGrid
          entries={[
            {
              label: "Forges your bankroll covers if all fail",
              value:
                analytic.forgesBankrollCovers === Number.POSITIVE_INFINITY
                  ? "no fixed limit"
                  : formatCount(analytic.forgesBankrollCovers),
            },
            {
              label: "Chance bankroll runs out before a precursor",
              value: percent(analytic.ruinProbability),
            },
            {
              label: `Bankroll to guarantee ${formatCount(inputs.attempts)} forges`,
              value: <Money copper={analytic.requiredBankrollCopper} />,
            },
            {
              label: "Shortfall for that guarantee",
              value:
                analytic.bankrollShortfallCopper > 0 ? (
                  <Money copper={analytic.bankrollShortfallCopper} />
                ) : (
                  "none"
                ),
            },
          ]}
        />
        <p className="text-sm text-muted-foreground">
          This assumes you actually recover the failed-forge value every time,
          by selling, salvaging, or re-forging what comes back. If the returned
          weapons sit in your bank unsold, your real bankroll drains at the full
          forge cost and runs out sooner.
        </p>
      </section>

      <section
        aria-labelledby="sim-monte-carlo-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="sim-monte-carlo-heading" className="text-xl font-semibold">
          Simulated chases
        </h2>
        <p className="text-sm text-muted-foreground">
          {formatCount(TRIALS)} chases replayed with seed {seed}. Each one
          starts with your bankroll, pays for forges up front, banks the
          precursor or consolation value, and stops early if it cannot afford
          the next forge. Change the seed to see a different set of luck; the
          spread between seeds is part of the answer.
        </p>
        <StatGrid
          entries={[
            {
              label: "Chases with at least one precursor",
              value: percent(sim.probabilityAtLeastOne),
            },
            {
              label: "Chases ending in profit",
              value: percent(sim.probabilityProfitable),
            },
            {
              label: "Average precursors / chase",
              value: sim.meanPrecursors.toFixed(2),
            },
            {
              label: "Average profit / chase",
              value: <Money copper={Math.round(sim.meanProfitCopper)} signed />,
            },
            {
              label: "Median profit / chase",
              value: (
                <Money copper={Math.round(sim.profitPercentiles.p50)} signed />
              ),
            },
            {
              label: "Bad-luck profit (5th percentile)",
              value: (
                <Money copper={Math.round(sim.profitPercentiles.p5)} signed />
              ),
            },
            {
              label: "Good-luck profit (95th percentile)",
              value: (
                <Money copper={Math.round(sim.profitPercentiles.p95)} signed />
              ),
            },
            {
              label: "Worst simulated chase",
              value: <Money copper={Math.round(sim.minProfitCopper)} signed />,
            },
            {
              label: "Best simulated chase",
              value: <Money copper={Math.round(sim.maxProfitCopper)} signed />,
            },
            {
              label: "Chases that ran out of bankroll early",
              value: percent(sim.stoppedEarlyRate),
            },
            {
              label: "Ran out before any precursor",
              value: percent(sim.ruinBeforeFirstPrecursorRate),
            },
            {
              label: "Median forges to first (successful chases)",
              value:
                sim.medianForgesToFirstAmongSuccesses === null
                  ? "none succeeded"
                  : formatCount(
                      Math.round(sim.medianForgesToFirstAmongSuccesses),
                    ),
            },
          ]}
        />
      </section>

      <NoteCallout title="Read this before forging">
        <p>
          Variance here is brutal. At the default estimate, more than a third of
          120-forge sessions produce no precursor at all, and the average chase
          is pulled up by rare, very lucky ones. Positive expected value only
          shows up across many precursors; one chase is mostly luck, and the
          bankroll numbers above are the part that can actually hurt.
        </p>
        <p>
          The chance itself is uncertain. Player research summarized on the
          Guild Wars 2 Wiki puts four same-type exotics at about 0.83% per
          forge; older community estimates were closer to 0.72%. ArenaNet
          publishes neither number. Try both in the chance field and watch how
          much the answer moves before trusting either.
        </p>
        <p>
          Background:{" "}
          <a
            href="https://wiki.guildwars2.com/wiki/Precursor_weapon"
            className="underline underline-offset-2"
            rel="noopener noreferrer"
            target="_blank"
          >
            Precursor weapon
          </a>{" "}
          and{" "}
          <a
            href="https://wiki.guildwars2.com/wiki/Mystic_forge"
            className="underline underline-offset-2"
            rel="noopener noreferrer"
            target="_blank"
          >
            Mystic Forge
          </a>{" "}
          on the Guild Wars 2 Wiki.
        </p>
      </NoteCallout>

      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setForgeCostGold(DEFAULTS.forgeCostGold);
            setPrecursorGold(DEFAULTS.precursorGold);
            setConsolationGold(DEFAULTS.consolationGold);
            setChancePercent(DEFAULTS.chancePercent);
            setAttemptsText(DEFAULTS.attempts);
            setBankrollGold(DEFAULTS.bankrollGold);
            setSeedText(DEFAULTS.seed);
          }}
        >
          Reset example values
        </Button>
      </div>
    </div>
  );
}
