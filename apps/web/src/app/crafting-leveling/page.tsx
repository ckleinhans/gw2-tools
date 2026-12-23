import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { CurrencyLabel, ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import {
  FilterField,
  NoteCallout,
  ToolHeader,
  selectClassName,
} from "@/components/tool-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DISCIPLINES } from "@/lib/crafting-leveling";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { decodeSession, SESSION_COOKIE } from "@/server/account-session";
import { getCraftingLeveling } from "@/server/crafting-leveling";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";

export const metadata: Metadata = {
  title: "Crafting leveling",
  description:
    "Fast or cheap Guild Wars 2 crafting leveling paths per discipline, from official recipes and current prices, personalized with a connected account (unofficial).",
};
export const dynamic = "force-dynamic";

export default async function CraftingLevelingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (k: string) =>
    typeof params[k] === "string" ? params[k] : undefined;
  const discipline = one("discipline") ?? "Armorsmith";
  const mode = one("mode") === "fast" ? "fast" : "cheap";
  const start = one("start") ? Number(one("start")) : undefined;
  const target = one("target") ? Number(one("target")) : undefined;
  const cookieStore = await cookies();
  const session = decodeSession(cookieStore.get(SESSION_COOKIE)?.value);
  const db = getDb();
  const [data, freshness] = await Promise.all([
    safe(
      "crafting-leveling",
      () =>
        getCraftingLeveling(db, session, { discipline, mode, start, target }),
      null,
    ),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <ToolHeader
        title="Crafting leveling"
        description="Fast or cheap leveling paths per discipline from official recipes and current prices."
        freshness={freshness}
      />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <FilterField label="Discipline" htmlFor="discipline">
          <select
            id="discipline"
            name="discipline"
            defaultValue={discipline}
            className={selectClassName}
          >
            {DISCIPLINES.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Path" htmlFor="mode">
          <select
            id="mode"
            name="mode"
            defaultValue={mode}
            className={selectClassName}
          >
            <option value="cheap">Cheap (least gold)</option>
            <option value="fast">Fast (fewer crafts)</option>
          </select>
        </FilterField>
        <FilterField label="Start rating (blank = account)" htmlFor="start">
          <Input
            id="start"
            name="start"
            type="number"
            min={0}
            max={500}
            defaultValue={one("start") ?? ""}
            className="w-36"
          />
        </FilterField>
        <FilterField label="Target rating" htmlFor="target">
          <Input
            id="target"
            name="target"
            type="number"
            min={0}
            max={500}
            defaultValue={one("target") ?? ""}
            className="w-32"
          />
        </FilterField>
        <Button type="submit">Build plan</Button>
      </form>

      {!data?.account.personalized && (
        <p className="text-sm text-muted-foreground">
          <Link href="/account" className="underline underline-offset-2">
            Connect an API key
          </Link>{" "}
          to personalize this with your rating, owned materials, and unlocked
          recipes.
        </p>
      )}
      {data?.warnings.map((w) => (
        <NoteCallout key={w} title="Heads up">
          <p>{w}</p>
        </NoteCallout>
      ))}

      {!data || data.plan.steps.length === 0 ? (
        <EmptyState title="No leveling plan to show">
          The recipe catalog may still be syncing, or the start rating is
          already at the target.
        </EmptyState>
      ) : (
        <>
          <p className="text-sm">
            {data.discipline} {data.startRating} → {data.targetRating}:{" "}
            {data.plan.totalCrafts} crafts.
            {data.plan.reachedRating < data.targetRating && (
              <>
                {" "}
                This plan only reaches about{" "}
                {Math.floor(data.plan.reachedRating)} with the recipes and
                prices available, so treat the totals as partial.
              </>
            )}
            {data.account.personalized && (
              <>
                {" "}
                Personalized for {data.account.accountName}; owned materials are
                spent first, so the shopping list only covers the shortfall.
              </>
            )}
          </p>
          <Table>
            <TableBody>
              <TableRow>
                <TableCell>Initial Cost</TableCell>
                <TableCell className="text-right">
                  <Money copper={data.plan.totalGrossCost} />
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Expected Recovery</TableCell>
                <TableCell className="text-right">
                  −<Money copper={data.plan.totalResaleCredit} />
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-semibold">
                  Expected Final Cost
                </TableCell>
                <TableCell className="text-right font-semibold">
                  <Money copper={data.plan.totalNetCost} />
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>

          {data.plan.segments.length > 1 && (
            <section aria-labelledby="segments-heading">
              <h2 id="segments-heading" className="font-semibold">
                By segment
              </h2>
              <Table className="text-xs sm:text-sm">
                <TableHeader>
                  <TableRow>
                    <TableHead>Rating</TableHead>
                    <TableHead className="text-right">Crafts</TableHead>
                    <TableHead className="text-right">Initial</TableHead>
                    <TableHead className="text-right">Recovery</TableHead>
                    <TableHead className="text-right">Final</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.plan.segments.map((segment) => (
                    <TableRow key={segment.fromRating}>
                      <TableCell className="whitespace-nowrap">
                        {segment.fromRating}–{segment.toRating}
                      </TableCell>
                      <TableCell className="text-right">
                        {segment.crafts}
                      </TableCell>
                      <TableCell className="text-right">
                        <Money copper={segment.grossCost} />
                      </TableCell>
                      <TableCell className="text-right">
                        −<Money copper={segment.resaleCredit} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Money copper={segment.netCost} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <details className="mt-2">
                <summary className="cursor-pointer text-sm text-muted-foreground">
                  Per-tier breakdown
                </summary>
                <Table className="text-xs sm:text-sm">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Rating</TableHead>
                      <TableHead className="text-right">Crafts</TableHead>
                      <TableHead className="text-right">Initial</TableHead>
                      <TableHead className="text-right">Recovery</TableHead>
                      <TableHead className="text-right">Final</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.plan.tiers.map((tier) => (
                      <TableRow key={tier.fromRating}>
                        <TableCell className="whitespace-nowrap">
                          {tier.fromRating}–{tier.toRating}
                        </TableCell>
                        <TableCell className="text-right">
                          {tier.crafts}
                        </TableCell>
                        <TableCell className="text-right">
                          <Money copper={tier.grossCost} />
                        </TableCell>
                        <TableCell className="text-right">
                          −<Money copper={tier.resaleCredit} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Money copper={tier.netCost} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </details>
            </section>
          )}
          <section aria-labelledby="shopping-heading">
            <h2 id="shopping-heading" className="font-semibold">
              Shopping list
            </h2>
            {data.plan.shoppingList.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                You already own everything this plan needs.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead className="text-right">Buy</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.plan.shoppingList.map((row) => (
                    <TableRow key={row.itemId}>
                      <TableCell className="min-w-56">
                        {row.itemId === -1 || row.itemId === -2 ? (
                          <span className="inline-flex items-center gap-1.5">
                            <CurrencyLabel
                              name={row.itemId === -1 ? "Coin" : "Karma"}
                              icon={
                                row.itemId === -1
                                  ? data.coinIcon
                                  : data.karmaIcon
                              }
                            />
                            <span className="text-muted-foreground">
                              (vendor ingredient
                              {row.itemId === -2
                                ? ", not counted in gold cost"
                                : ""}
                              )
                            </span>
                          </span>
                        ) : (
                          <ItemLink
                            id={row.itemId}
                            name={row.name}
                            icon={row.icon}
                            rarity={row.rarity}
                          />
                        )}
                      </TableCell>
                      <TableCell className="text-right">{row.count}</TableCell>
                      <TableCell className="text-right">
                        <Money copper={row.cost} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>
          <section aria-labelledby="steps-heading">
            <h2 id="steps-heading" className="font-semibold">
              Crafting steps, in order
            </h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Rating</TableHead>
                  <TableHead>Make</TableHead>
                  <TableHead className="text-right">Times</TableHead>
                  <TableHead className="text-right">Est. gain/craft</TableHead>
                  <TableHead className="text-right">Net cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.plan.steps.map((step, i) => (
                  <TableRow
                    key={`${step.fromRating}-${step.recipe.recipeId}-${step.discovery ? "d" : "r"}`}
                  >
                    <TableCell>{i + 1}</TableCell>
                    <TableCell>
                      {step.fromRating}–{step.toRating}
                    </TableCell>
                    <TableCell className="min-w-56">
                      <span className="flex min-w-0 items-center gap-1.5">
                        {step.discovery && (
                          <span className="shrink-0">Discover:</span>
                        )}
                        <ItemLink
                          id={step.recipe.outputItemId}
                          name={step.recipe.outputName}
                          icon={step.recipe.outputIcon}
                          rarity={step.recipe.outputRarity}
                          className="min-w-0"
                        />
                      </span>
                    </TableCell>
                    <TableCell className="text-right">{step.crafts}</TableCell>
                    <TableCell className="text-right">
                      {step.gainPerCraft}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money copper={step.netCost} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
          <section aria-labelledby="sell-heading">
            <h2 id="sell-heading" className="font-semibold">
              Sell list
            </h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Sell</TableHead>
                  <TableHead className="text-right">
                    Expected recovery
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.plan.sellList.map((row) => (
                  <TableRow key={row.itemId}>
                    <TableCell className="min-w-56">
                      <ItemLink
                        id={row.itemId}
                        name={row.name}
                        icon={row.icon}
                        rarity={row.rarity}
                      />
                    </TableCell>
                    <TableCell className="text-right">{row.count}</TableCell>
                    <TableCell className="text-right">
                      <Money copper={row.credit} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        </>
      )}
      <NoteCallout title="About the XP numbers">
        <p>
          The official API does not publish crafting XP, so gain per craft uses
          the community-documented formula: finished items beat components,
          components beat refinement, gains decay as you outlevel a recipe, and
          discovering a recipe for the first time grants a large bonus, which is
          why the plan discovers many distinct items instead of repeating one
          item per band. Both modes price ingredients at the lowest sell listing
          (instant buy, or a vendor coin price when that is cheaper; karma
          vendor ingredients such as Chef produce are priced at 0 gold with the
          karma total shown in the shopping list) and credit resale at the
          highest buy order after the 15% Trading Post fees, capped by buy-order
          depth so a plan never assumes it can sell unlimited output at that
          price; bulk material buys beyond listing depth are priced higher for
          the same reason. Placing buy orders for materials instead will usually
          make the initial cost lower than shown. Recipe-sheet recipes are only
          used when a connected account has unlocked them. Crafting boosters
          will make the real climb faster and cheaper than shown. For a
          long-standing community guide, see{" "}
          <a
            className="underline underline-offset-2"
            href="https://gw2crafts.net/"
            rel="noreferrer"
          >
            gw2crafts.net
          </a>{" "}
          (linked, not scraped).
        </p>
      </NoteCallout>
    </div>
  );
}
