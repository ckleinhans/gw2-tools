import type { Metadata } from "next";

import { EmptyState } from "@/components/empty-state";
import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  NoteCallout,
  SectionHeading,
  ToolHeader,
  stickyFirstCellClassName,
  stickyFirstHeadClassName,
} from "@/components/tool-ui";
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
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount, formatDateTime } from "@/lib/format";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";
import {
  getWizardsVault,
  type WizardsVaultData,
  type WizardsVaultRow,
} from "@/server/wizards-vault";

export const metadata: Metadata = {
  title: "Wizard's Vault value",
  description:
    "What to buy first with Astral Acclaim: every Wizard's Vault reward " +
    "ranked by gold per 100 acclaim (unofficial).",
};
export const revalidate = 60;

const EMPTY_VAULT: WizardsVaultData = {
  season: null,
  rows: [],
  objectives: [],
  apiAvailable: false,
  pricesAvailable: false,
  fetchedAt: new Date(0).toISOString(),
};

const SOURCE_LABELS: Record<
  NonNullable<WizardsVaultRow["valueSource"]>,
  string
> = {
  "trading-post": "Trading Post",
  "face-value": "Face value",
  currency: "Currency",
  "gem-store": "Gem Store",
};

function goldPer100(row: WizardsVaultRow) {
  if (row.goldPer100Acclaim === null) {
    return <span className="text-muted-foreground">unpriced</span>;
  }
  const digits = row.goldPer100Acclaim < 0.1 ? 3 : 2;
  return (
    <span className="tabular-nums">
      {row.goldPer100Acclaim.toFixed(digits)}g
    </span>
  );
}

function sourceBadge(row: WizardsVaultRow) {
  if (row.valueSource === null) return null;
  return (
    <Badge variant="outline" nowrap>
      {SOURCE_LABELS[row.valueSource]}
    </Badge>
  );
}

export default async function WizardsVaultPage() {
  const db = getDb();
  const [data, freshness] = await Promise.all([
    safe("wizards-vault", () => getWizardsVault(db), EMPTY_VAULT),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);
  const priced = data.rows.filter((row) => row.rank !== null);
  const unpricedCount = data.rows.length - priced.length;
  const top = priced.slice(0, 3);

  return (
    <div className="flex flex-col gap-6">
      <ToolHeader
        title="Wizard's Vault value"
        description={<>Season rewards ranked by gold per 100 Astral Acclaim.</>}
        freshness={freshness}
      />

      {!data.apiAvailable ? (
        <EmptyState title="Can't reach the Guild Wars 2 API">
          The current season&apos;s rewards could not be loaded, so there is
          nothing honest to rank right now. Try again in a few minutes.
        </EmptyState>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Buy these first</CardTitle>
              <CardDescription>
                {data.season && (
                  <>
                    {data.season.title}, ending{" "}
                    <time dateTime={data.season.end}>
                      {formatDateTime(data.season.end)}
                    </time>
                    .{" "}
                  </>
                )}
                Trading Post rows are net of fees (list undercutting the lowest
                seller by 1c). Account-bound rows use face value, the laurel
                rate, or their Gem Store price in gold.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {top.length === 0 ? (
                <EmptyState
                  title={
                    data.pricesAvailable
                      ? "No priced rewards yet"
                      : "Prices are unavailable right now"
                  }
                >
                  {data.pricesAvailable
                    ? "None of this season's rewards have a Trading Post price yet, so there is no gold ranking to show. The unpriced rewards below may still be exactly what you want."
                    : "Rewards cannot be ranked. The full list is below; check back once prices are back."}
                </EmptyState>
              ) : (
                <ol className="flex flex-col gap-2">
                  {top.map((row) => (
                    <li
                      key={row.id}
                      className="flex flex-wrap items-baseline gap-x-2 text-sm"
                    >
                      <span className="font-semibold tabular-nums">
                        {row.rank}.
                      </span>
                      <span className="flex items-center gap-1.5 font-medium">
                        <ItemLink
                          id={row.itemId}
                          name={row.itemName}
                          icon={row.itemIcon}
                          rarity={row.itemRarity}
                          iconSize={18}
                          className="inline-flex"
                        />
                        {row.itemCount > 1 && <>×{row.itemCount}</>}
                      </span>
                      <span className="text-muted-foreground">
                        for {formatCount(row.cost)} acclaim — about{" "}
                        {goldPer100(row)} per 100 acclaim (
                        <Money copper={Math.round(row.netValue ?? 0)} /> value)
                      </span>
                      {sourceBadge(row)}
                    </li>
                  ))}
                </ol>
              )}
              <p className="text-sm text-muted-foreground">
                Work down the table as you spend. Unpriced rewards (skins,
                starter kits, gear) are judged by whether you will use them, not
                by this ranking.
              </p>
            </CardContent>
          </Card>

          <section
            aria-labelledby="vault-rewards-heading"
            className="flex flex-col gap-3"
          >
            <SectionHeading id="vault-rewards-heading">
              All rewards this season
            </SectionHeading>
            {!data.pricesAvailable && (
              <NoteCallout title="Prices unavailable">
                <p>
                  Prices could not be read, so only face-value rewards are
                  ranked. The list itself is current; only the gold math is
                  missing.
                </p>
              </NoteCallout>
            )}
            <TableCard>
              <Table className="min-w-[48rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead
                      className={`${stickyFirstHeadClassName} pinned-narrow w-12 text-right`}
                    >
                      Rank
                    </TableHead>
                    <TableHead className="pinned-second left-12 z-30 shadow-[6px_0_6px_-6px_rgba(0,0,0,0.18)]">
                      Reward
                    </TableHead>
                    <TableHead>Shelf</TableHead>
                    <TableHead className="text-right">Acclaim cost</TableHead>
                    <TableHead className="text-right">TP sell / unit</TableHead>
                    <TableHead className="text-right">Value</TableHead>
                    <TableHead className="text-right">
                      Gold / 100 acclaim
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell
                        className={`${stickyFirstCellClassName} pinned-narrow w-12 text-right tabular-nums`}
                      >
                        {row.rank ?? (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="pinned-second sticky left-12 z-10 bg-card bg-clip-padding shadow-[6px_0_6px_-6px_rgba(0,0,0,0.18)]">
                        <ItemLink
                          id={row.itemId}
                          name={row.itemName}
                          icon={row.itemIcon}
                          rarity={row.itemRarity}
                        />
                        {row.itemCount > 1 && (
                          <span className="text-muted-foreground">
                            {" "}
                            ×{formatCount(row.itemCount)}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{row.type}</Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatCount(row.cost)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Money copper={row.unitSellPrice} />
                      </TableCell>
                      <TableCell className="text-right">
                        <span className="flex flex-col items-end gap-1">
                          <Money
                            copper={
                              row.netValue === null
                                ? null
                                : Math.round(row.netValue)
                            }
                          />
                          {row.valueDetail && (
                            <span className="text-xs text-muted-foreground">
                              {row.valueDetail}
                            </span>
                          )}
                          {sourceBadge(row)}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        {goldPer100(row)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
            <NoteCallout title="Read the fine print before you spend">
              <div className="flex flex-col gap-2">
                {unpricedCount > 0 && (
                  <p>
                    {unpricedCount} reward
                    {unpricedCount === 1 ? " is" : "s are"} unpriced: skins,
                    starter kits, and gear have no honest gold value. Unpriced
                    does not mean worthless.
                  </p>
                )}
                <p>
                  Purchase limits are not in the public API, so this page cannot
                  show how many of each reward you may buy this season or how
                  many you already bought. Check the vault in game: once you hit
                  a reward&apos;s limit, the next row down is your best
                  remaining rate.
                </p>
                <p>
                  Gem Store value is replacement cost: those items cannot be
                  sold back, so the gold is only real if you would have bought
                  them with gems. Prices and laurel/gem rates move, and a
                  Trading Post sale still has to complete. Astral Acclaim has a
                  wallet cap, so spend down before claiming more.
                </p>
              </div>
            </NoteCallout>
          </section>

          {data.objectives.length > 0 && (
            <section
              aria-labelledby="vault-objectives-heading"
              className="flex flex-col gap-3"
            >
              <SectionHeading id="vault-objectives-heading">
                Earning the acclaim
              </SectionHeading>
              <p className="max-w-3xl text-sm text-muted-foreground">
                This season&apos;s objective pool, by game mode. You will not be
                offered all of these — your daily and weekly objectives are
                drawn from the modes you pick and the expansions you own — but
                this is the menu they come from, and what each kind pays.
              </p>
              <TableCard>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Track</TableHead>
                      <TableHead className="text-right">
                        Objectives in pool
                      </TableHead>
                      <TableHead className="text-right">
                        Acclaim per objective
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.objectives.map((track) => (
                      <TableRow key={track.track}>
                        <TableCell className="font-medium">
                          {track.track}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatCount(track.count)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {track.acclaimRewards
                            .map((reward) => formatCount(reward))
                            .join(", ")}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableCard>
            </section>
          )}
        </>
      )}
    </div>
  );
}
