import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";

import { DailyCraftingCountdown } from "@/components/daily-crafting-countdown";
import { EmptyState } from "@/components/empty-state";
import { ItemLink } from "@/components/item-link";
import { Money } from "@/components/money";
import { NoteCallout, ToolHeader } from "@/components/tool-ui";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UNAVAILABLE_FRESHNESS } from "@/lib/types";
import { decodeSession, SESSION_COOKIE } from "@/server/account-session";
import {
  getDailyCrafting,
  type DailyCraftingData,
  type DailyCraftingRow,
} from "@/server/daily-crafting";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { safe } from "@/server/safe";

export const metadata: Metadata = {
  title: "Daily crafting",
  description:
    "Guild Wars 2 daily-cooldown crafts like charged quartz and " +
    "mithrillium: what they cost to make, what they feed into, and " +
    "which ones you have already done today (unofficial).",
};
// Personalized when an account is connected, and the done marks go
// stale at reset: never cached.
export const dynamic = "force-dynamic";

const EMPTY: DailyCraftingData = {
  rows: [],
  source: "fallback",
  account: {
    connected: false,
    accountName: null,
    doneKnown: false,
    doneCount: 0,
  },
  warnings: [],
  fetchedAt: new Date(0).toISOString(),
};

export default async function DailyCraftingPage() {
  const cookieStore = await cookies();
  const session = decodeSession(cookieStore.get(SESSION_COOKIE)?.value);
  const db = getDb();
  const [data, freshness] = await Promise.all([
    safe("daily-crafting", () => getDailyCrafting(db, session), EMPTY),
    safe("freshness", () => getFreshness(db), UNAVAILABLE_FRESHNESS),
  ]);
  const { account } = data;

  return (
    <div className="flex flex-col gap-4">
      <ToolHeader
        title="Daily crafting"
        description={
          <>
            A few recipes can only be made once a day, per account, no matter
            how many characters you have. They are the slow step behind ascended
            materials, so missing a day means waiting, or paying someone else
            who did not miss theirs. This page lists them, what the ingredients
            cost, and, if you connect an account, which ones you have already
            done today.
          </>
        }
        freshness={freshness}
      />

      <div className="flex flex-col gap-1">
        <DailyCraftingCountdown
          serverNowIso={
            data.fetchedAt === EMPTY.fetchedAt
              ? new Date().toISOString()
              : data.fetchedAt
          }
        />
        {account.connected && account.doneKnown ? (
          <p className="text-sm text-muted-foreground">
            {account.accountName}: {account.doneCount} of {data.rows.length}{" "}
            done today.
            {account.doneCount === data.rows.length &&
              data.rows.length > 0 &&
              " All of them. Nothing left until reset."}
          </p>
        ) : account.connected ? (
          <p className="text-sm text-muted-foreground">
            Connected as {account.accountName}, but today&apos;s marks are not
            available. See the note below.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Want this page to mark what you have already crafted today?{" "}
            <Link href="/account" className="underline underline-offset-2">
              Connect an API key
            </Link>{" "}
            with the progression permission. It is optional; the list and prices
            work without one.
          </p>
        )}
      </div>

      {data.warnings.length > 0 && (
        <NoteCallout title="Heads up">
          {data.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </NoteCallout>
      )}

      {data.rows.length === 0 ? (
        <EmptyState title="No daily crafts to show right now">
          The list could not be loaded. Try again in a bit; the usual five are
          charged quartz, mithrillium, elder spirit residue, silk weaving
          thread, and thick Elonian cord.
        </EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Daily craft</TableHead>
              <TableHead>Today</TableHead>
              <TableHead>Recipe</TableHead>
              <TableHead className="text-right">Cost to craft</TableHead>
              <TableHead className="text-right">Buy instead</TableHead>
              <TableHead>Craft or buy?</TableHead>
              <TableHead>Goes into</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.map((row) => (
              <DailyCraftingTableRow key={row.id} row={row} />
            ))}
          </TableBody>
        </Table>
      )}

      <section
        aria-labelledby="daily-crafting-how-heading"
        className="max-w-3xl rounded-xl border px-4 py-3"
      >
        <h2 id="daily-crafting-how-heading" className="font-semibold">
          How the daily cooldown works
        </h2>
        <div className="mt-2 flex flex-col gap-2 text-sm text-muted-foreground">
          <p>
            Each of these can be crafted once per account per day. Making one on
            a second character does not get you a second one, and the timer is
            not 24 hours from when you crafted. Everything comes back at the
            same moment for everyone: midnight UTC, the daily reset. Craft at
            23:59 UTC and again at 00:01 UTC and you have made two in two
            minutes, perfectly legally.
          </p>
          <p>
            The daily items themselves are account-bound, so you cannot buy one
            from another player to skip the wait. What you can buy is the
            finished material they feed into, like a Deldrimor Steel Ingot or a
            Bolt of Damask. That is the real trade: craft a little every day and
            pay ingredient prices, or skip the routine and pay the market price
            when you need the material. The &ldquo;goes into&rdquo; column shows
            what that finished material sells for.
          </p>
          <p>
            Charged quartz is the odd one out. It is not made at a crafting
            station; you take 25 quartz crystals to a place of power, like a
            hero point, and charge them there. It still counts against the same
            daily reset.
          </p>
        </div>
      </section>
    </div>
  );
}

function DailyCraftingTableRow({ row }: { row: DailyCraftingRow }) {
  return (
    <TableRow>
      <TableCell className="min-w-48 align-top">
        {row.item ? (
          <ItemLink
            id={row.item.itemId}
            name={row.item.name}
            icon={row.item.icon}
            rarity={row.item.rarity}
          />
        ) : (
          <span className="font-medium">{row.label}</span>
        )}
        {row.note && (
          <p className="mt-1 max-w-xs text-xs text-muted-foreground">
            {row.note}
          </p>
        )}
      </TableCell>
      <TableCell className="align-top">
        {row.done === null ? (
          <span className="text-muted-foreground">—</span>
        ) : row.done ? (
          <Badge>Done</Badge>
        ) : (
          <Badge variant="outline">Not yet</Badge>
        )}
      </TableCell>
      <TableCell className="min-w-48 align-top">
        {row.recipe ? (
          <div className="flex flex-col gap-1">
            <span>
              {row.recipe.disciplines.join(", ") || "Any discipline"}
              {row.recipe.minRating > 0 && ` ${row.recipe.minRating}`}
              {row.recipe.outputCount > 1 &&
                ` · makes ${row.recipe.outputCount}`}
            </span>
            {row.recipe.ingredients.length > 0 && (
              <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                {row.recipe.ingredients.map((ingredient, index) => (
                  <li key={index} className="flex min-w-0 items-center gap-1.5">
                    <span className="tabular-nums">{ingredient.count}×</span>
                    {ingredient.itemId !== null ? (
                      <ItemLink
                        id={ingredient.itemId}
                        name={ingredient.name}
                        icon={ingredient.icon}
                        rarity={ingredient.rarity}
                        iconSize={18}
                      />
                    ) : (
                      <span>{ingredient.name}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell className="text-right align-top">
        <Money copper={row.costToCraft} />
      </TableCell>
      <TableCell className="text-right align-top">
        {row.directBuy === null && row.item && !row.item.tradable ? (
          <span className="text-muted-foreground">Account-bound</span>
        ) : (
          <Money copper={row.directBuy} />
        )}
      </TableCell>
      <TableCell className="min-w-48 align-top">
        <div className="flex flex-col gap-1">
          <span>{row.verdict.message}</span>
          {row.verdict.savingCopper !== null &&
            row.verdict.savingCopper > 0 && (
              <span className="text-xs text-muted-foreground">
                Difference: <Money copper={row.verdict.savingCopper} />
              </span>
            )}
        </div>
      </TableCell>
      <TableCell className="min-w-40 align-top">
        {row.usedFor ? (
          <div className="flex flex-col gap-1">
            <ItemLink
              id={row.usedFor.itemId}
              name={row.usedFor.name}
              icon={row.usedFor.icon}
              rarity={row.usedFor.rarity}
            />
            <span className="text-xs text-muted-foreground">
              Sells for <Money copper={row.usedFor.sellPrice} />
            </span>
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
    </TableRow>
  );
}
