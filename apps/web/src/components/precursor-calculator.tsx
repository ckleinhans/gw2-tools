"use client";

import { useState } from "react";

import { Money } from "@/components/money";
import { NoteCallout, selectClassName } from "@/components/tool-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TableScroll } from "@/components/ui/table-scroll";
import {
  PRECURSOR_PRESETS,
  SENSITIVITY_PROBABILITIES,
  precursorGamble,
} from "@/lib/forge-calc";
import { formatCount } from "@/lib/format";

/**
 * Precursor gamble EV calculator. Rates are published player-research
 * estimates (see lib/forge-calc.ts for provenance), shown with a
 * sensitivity table because the true rate is not published by
 * ArenaNet and small rate changes swing the answer.
 */

function GoldField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        type="number"
        min={0}
        step="any"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-36"
      />
    </div>
  );
}

function parseGold(value: string): number {
  const gold = Number(value);
  return Number.isFinite(gold) && gold > 0 ? Math.round(gold * 10_000) : 0;
}

export function PrecursorCalculator() {
  const [inputGold, setInputGold] = useState("1");
  const [precursorGold, setPrecursorGold] = useState("500");
  const [consolationGold, setConsolationGold] = useState("0.8");
  const [presetId, setPresetId] = useState(PRECURSOR_PRESETS[0]!.id);
  const [probabilityPercent, setProbabilityPercent] = useState("0.83");
  const [attempts, setAttempts] = useState("120");

  const probability = Number(probabilityPercent) / 100;
  const inputs = {
    inputPriceCopper: parseGold(inputGold),
    precursorValueCopper: parseGold(precursorGold),
    consolationValueCopper: parseGold(consolationGold),
    probability: Number.isFinite(probability) ? probability : 0.0083,
    attempts: Math.max(1, Math.floor(Number(attempts) || 1)),
  };
  const result = precursorGamble(inputs);
  const preset = PRECURSOR_PRESETS.find((entry) => entry.id === presetId);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <GoldField
          id="precursor-input"
          label="Input weapon price (gold, each)"
          value={inputGold}
          onChange={setInputGold}
        />
        <GoldField
          id="precursor-value"
          label="Precursor value (gold)"
          value={precursorGold}
          onChange={setPrecursorGold}
        />
        <GoldField
          id="precursor-consolation"
          label="Consolation outcome value (gold)"
          value={consolationGold}
          onChange={setConsolationGold}
        />
        <div>
          <label
            htmlFor="precursor-preset"
            className="mb-1 block text-sm font-medium"
          >
            Rate preset
          </label>
          <select
            id="precursor-preset"
            value={presetId}
            onChange={(event) => {
              const next = PRECURSOR_PRESETS.find(
                (entry) => entry.id === event.target.value,
              );
              setPresetId(event.target.value);
              if (next) {
                setProbabilityPercent(String(next.probability * 100));
              }
            }}
            className={selectClassName}
          >
            {PRECURSOR_PRESETS.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
            <option value="custom">Custom rate</option>
          </select>
        </div>
        <div>
          <label
            htmlFor="precursor-probability"
            className="mb-1 block text-sm font-medium"
          >
            Precursor chance % / attempt
          </label>
          <Input
            id="precursor-probability"
            type="number"
            min={0.001}
            max={50}
            step="any"
            value={probabilityPercent}
            onChange={(event) => {
              setProbabilityPercent(event.target.value);
              setPresetId("custom");
            }}
            className="w-36"
          />
        </div>
        <div>
          <label
            htmlFor="precursor-attempts"
            className="mb-1 block text-sm font-medium"
          >
            Attempts
          </label>
          <Input
            id="precursor-attempts"
            type="number"
            min={1}
            max={100000}
            value={attempts}
            onChange={(event) => setAttempts(event.target.value)}
            className="w-28"
          />
        </div>
      </div>

      {preset && (
        <p className="text-sm text-muted-foreground">{preset.source}</p>
      )}

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            label: "Cost per attempt (4 inputs)",
            value: <Money copper={result.attemptCostCopper} />,
          },
          {
            label: "Expected value / attempt",
            value: <Money copper={result.expectedValueCopper} />,
          },
          {
            label: "Expected profit / attempt",
            value: <Money copper={result.expectedProfitCopper} signed />,
          },
          {
            label: "Expected attempts to precursor",
            value: formatCount(Math.round(result.expectedAttempts)),
          },
          {
            label: "Median attempts (50% by then)",
            value: formatCount(result.medianAttempts),
          },
          {
            label: "Expected net cost per precursor",
            value: <Money copper={result.expectedNetCostCopper} />,
          },
          {
            label: "Expected saving vs precursor value",
            value: <Money copper={result.expectedSavingCopper} signed />,
          },
          {
            label: `Chance in ${formatCount(inputs.attempts)} attempts`,
            value: `${(result.chanceAtLeastOne * 100).toFixed(1)}%`,
          },
        ].map((entry) => (
          <div key={entry.label} className="rounded-xl border px-3 py-2">
            <dt className="text-xs text-muted-foreground">{entry.label}</dt>
            <dd className="mt-0.5 font-medium tabular-nums">{entry.value}</dd>
          </div>
        ))}
      </dl>

      <TableScroll className="rounded-xl border">
        <table className="w-full border-separate border-spacing-0 caption-bottom text-sm">
          <caption className="px-3 py-2 text-left font-medium">
            Sensitivity: expected net cost per precursor by assumed rate
          </caption>
          <thead className="sm:sticky sm:top-0 sm:z-20">
            <tr className="border-b">
              <th className="sticky top-[var(--site-header-height)] z-20 bg-card bg-clip-padding px-3 sm:top-0 py-2 text-left font-medium text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]">
                Assumed chance
              </th>
              <th className="sticky top-[var(--site-header-height)] z-20 bg-card bg-clip-padding px-3 sm:top-0 py-2 text-right font-medium text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]">
                Expected attempts
              </th>
              <th className="sticky top-[var(--site-header-height)] z-20 bg-card bg-clip-padding px-3 sm:top-0 py-2 text-right font-medium text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]">
                Expected net cost
              </th>
              <th className="sticky top-[var(--site-header-height)] z-20 bg-card bg-clip-padding px-3 sm:top-0 py-2 text-right font-medium text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]">
                Expected saving
              </th>
            </tr>
          </thead>
          <tbody>
            {SENSITIVITY_PROBABILITIES.map((rate) => {
              const row = precursorGamble({ ...inputs, probability: rate });
              return (
                <tr key={rate} className="border-b last:border-0">
                  <td className="px-3 py-2 tabular-nums">
                    {(rate * 100).toFixed(2)}%
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatCount(Math.round(row.expectedAttempts))}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Money copper={row.expectedNetCostCopper} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Money copper={row.expectedSavingCopper} signed />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>

      <NoteCallout title="Variance is the point">
        <p>
          Expected value is an average over many precursors. A single chase
          routinely runs two to three times the expected attempts, and the
          consolation value assumes you actually sell or reuse every
          non-precursor outcome at the stated price. Four weapons of the same
          type (average level 75+) guarantee the output type; mixing types
          dilutes the chance of the specific precursor you want.
        </p>
        <p>
          Rates:{" "}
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
            setInputGold("1");
            setPrecursorGold("500");
            setConsolationGold("0.8");
            setPresetId(PRECURSOR_PRESETS[0]!.id);
            setProbabilityPercent("0.83");
            setAttempts("120");
          }}
        >
          Reset example values
        </Button>
      </div>
    </div>
  );
}
